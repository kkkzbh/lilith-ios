//! KDE 上的桌面：把 `kwin.js` 放进 KWin，它经 D-Bus 说鼠标位置和窗口的变化，游戏从窗口里认；播放器也在 D-Bus 上，有没有人用麦克风问声音系统。
//! 在单独的线程里听，鼠标动的时候不占界面。

mod players;
mod playing;
mod screen;

use std::{
    path::PathBuf,
    sync::{Mutex, PoisonError},
};

use gio::{
    BusNameWatcherFlags, BusType, DBusCallFlags, DBusConnection, DBusInterfaceInfo, DBusNodeInfo,
    glib::{self, MainContext, MainLoop, Variant, variant::ToVariant},
};
use gio_unix::DesktopAppInfo;
use tokio::sync::{Mutex as Turn, oneshot, watch};

use super::{DOING, DeskWindow, Doing, TURNED, Turned, WINDOWS, at, forget};
use crate::sound::Sound;

const SCRIPT: &str = include_str!("kwin.js");
/// 脚本在 KWin 里的名字：上次没能正常退出时，凭它撤掉旧的。
const NAME: &str = "lilith-desk";
const PATH: &str = "/desk";
const INTERFACE: &str = r#"<node><interface name="bot.lilith.Desk">
    <method name="moveCursor"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <method name="setWindows"><arg type="s" direction="in"/></method>
    <method name="setBig"><arg type="s" direction="in"/></method>
    <method name="turnTo"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
</interface></node>"#;
const KWIN: &str = "org.kde.KWin";
/// 等 KWin 回答最多等多久（毫秒）。
const PATIENCE: i32 = 2_000;

/// 正在听的那条线程。停下要等脚本撤掉，这段时间一直锁着：接着又开始听的排在后面，新放的脚本不会被这次撤掉。
static LISTENING: Turn<Option<Listening>> = Turn::const_new(None);
/// 看得出对方在做什么的几样东西。
static SEEN: Mutex<Seen> = Mutex::new(Seen::NOTHING);

#[derive(Default)]
struct Seen {
    /// 用着的窗口在 KWin 里的编号，和它的程序的分类。
    window: Option<String>,
    app: Vec<String>,
    /// 在放的各个播放器的分类。
    players: Vec<Vec<String>>,
    /// 正在出声的各个程序的分类。
    sounding: Vec<Vec<String>>,
    meeting: bool,
}

impl Seen {
    const NOTHING: Self = Self {
        window: None,
        app: Vec::new(),
        players: Vec::new(),
        sounding: Vec::new(),
        meeting: false,
    };
}

fn see(change: impl FnOnce(&mut Seen)) {
    let mut seen = SEEN.lock().unwrap_or_else(PoisonError::into_inner);
    change(&mut seen);
    let doing = Doing::read(&seen.app, &seen.players, &seen.sounding, seen.meeting);
    DOING.tell(doing);
}

struct Listening {
    turning: MainLoop,
    /// 脚本撤掉了。
    gone: oneshot::Receiver<()>,
    _sound: Sound,
}

pub async fn follow(on: bool) {
    let mut listening = LISTENING.lock().await;
    if on {
        listening.get_or_insert_with(listen);
    } else if let Some(Listening { turning, gone, .. }) = listening.take() {
        // 在那条线程里叫停：它还没转起来时直接叫停不算数
        let context = turning.context();
        context.invoke(move || turning.quit());
        let _ = gone.await;
        see(|seen| *seen = Seen::NOTHING);
        forget();
    }
}

/// 让 KWin 切回对方刚才用着的窗口。普通程序不能把键盘交给别的窗口，切换窗口的搜索（KRunner 用的那一个）可以。
pub fn give_back() {
    let window = (SEEN.lock().unwrap_or_else(PoisonError::into_inner))
        .window
        .clone();
    let Some(window) = window else { return };
    std::thread::spawn(move || {
        let bus = gio::bus_get_sync(BusType::Session, gio::Cancellable::NONE);
        let given = bus.map_err(reason).and_then(|bus| {
            let which = (format!("0_{window}"), "").to_variant();
            ask(
                &bus,
                "/WindowsRunner",
                "org.kde.krunner1",
                "Run",
                Some(which),
            )
        });
        if let Err(error) = given {
            log::info!("键盘没有还回去：{error}");
        }
    });
}

fn listen() -> Listening {
    let context = MainContext::new();
    let turning = MainLoop::new(Some(&context), false);
    let (done, gone) = oneshot::channel();
    let on = turning.clone();
    std::thread::Builder::new()
        .name("desk".into())
        .spawn(move || {
            let heard = context.with_thread_default(|| hear(&on));
            if let Err(error) = heard.map_err(|error| error.to_string()).flatten() {
                log::info!("听不到桌面上的事：{error}");
            }
            let _ = done.send(());
        })
        .expect("开得了线程");
    Listening {
        turning,
        gone,
        _sound: Sound::listen(|now| {
            let sounding = now.playing.iter().map(|app| categories(app)).collect();
            see(|seen| (seen.meeting, seen.sounding) = (now.microphone, sounding));
        }),
    }
}

/// 听到叫停为止。KWin 重新启动过，脚本也重新放。
fn hear(turning: &MainLoop) -> Result<(), String> {
    let bus = gio::bus_get_sync(BusType::Session, gio::Cancellable::NONE).map_err(reason)?;
    let node = DBusNodeInfo::for_xml(INTERFACE).map_err(reason)?;
    let interface: DBusInterfaceInfo = node.interfaces().first().cloned().ok_or("没有接口")?;
    let (big, seen) = watch::channel(playing::Big::new());
    let object = bus
        .register_object(PATH, &interface)
        .method_call(move |_, _, _, _, method, values, reply| {
            if let ("setBig", Some((text,))) = (method, values.get::<(String,)>()) {
                let _ = big.send(serde_json::from_str(&text).unwrap_or_default());
            }
            heard(method, &values);
            reply.return_value(None);
        })
        .build()
        .map_err(reason)?;
    let watching = gio::bus_watch_name_on_connection(
        &bus,
        KWIN,
        BusNameWatcherFlags::NONE,
        |bus, _, _| {
            if let Err(error) = load(&bus) {
                log::info!("KWin 没有收下脚本：{error}");
            }
        },
        |_, _| {
            *at() = None;
            WINDOWS.tell(None);
            TURNED.tell(None);
            see(|seen| (seen.window, seen.app) = (None, Vec::new()));
        },
    );
    let players = players::follow(&bus, |playing| {
        let kinds = playing.iter().map(|app| categories(app)).collect();
        see(|seen| seen.players = kinds);
    });
    let playing = MainContext::ref_thread_default().spawn_local(playing::follow(seen));
    turning.run();
    playing.abort();
    drop(players);
    gio::bus_unwatch_name(watching);
    let _ = bus.unregister_object(object);
    let _ = unload(&bus);
    Ok(())
}

fn heard(method: &str, values: &Variant) {
    match method {
        "moveCursor" => {
            if let Some((x, y)) = values.get::<(i32, i32)>() {
                *at() = Some([x.into(), y.into()]);
            }
        }
        "setWindows" => {
            let windows = values
                .get::<(String,)>()
                .and_then(|(text,)| read(&text).ok());
            if let Some(windows) = windows {
                WINDOWS.tell(Some(windows));
            }
        }
        "turnTo" => {
            if let Some((app, window, x, y)) = values.get::<(String, String, i32, i32)>() {
                see(|seen| (seen.window, seen.app) = (Some(window), categories(&app)));
                let times = TURNED.now().map_or(0, |last| last.times) + 1;
                TURNED.tell(Some(Turned {
                    times,
                    x: x.into(),
                    y: y.into(),
                }));
            }
        }
        _ => {}
    }
}

/// 一个程序的启动项写明的分类；没有这个启动项时为空。
fn categories(app: &str) -> Vec<String> {
    let listed = (!app.is_empty())
        .then(|| DesktopAppInfo::new(&format!("{app}.desktop")))
        .flatten()
        .and_then(|info| info.categories());
    let listed = listed.as_deref().unwrap_or_default();
    (listed.split(';').filter(|one| !one.is_empty()))
        .map(String::from)
        .collect()
}

fn read(text: &str) -> serde_json::Result<Vec<DeskWindow>> {
    serde_json::from_str(text)
}

fn load(bus: &DBusConnection) -> Result<(), String> {
    let us = bus.unique_name().ok_or("没有连上 D-Bus")?;
    let content = SCRIPT
        .replace("%1", &us)
        .replace("%2", &std::process::id().to_string())
        .replace("%3", NAME);
    let path = script_path();
    std::fs::write(&path, content).map_err(reason)?;
    let _ = unload(bus);
    let path = path.to_string_lossy().into_owned();
    let (id,) = call(
        bus,
        "/Scripting",
        "Scripting",
        "loadScript",
        Some((path, NAME).to_variant()),
    )?
    .get::<(i32,)>()
    .ok_or("KWin 的回答看不懂")?;
    if id < 0 {
        return Err("KWin 不收".into());
    }
    // 不按编号去叫 `/Scripting/Script{id}`：KWin 卸掉过脚本之后编号会重复，叫到的可能是别人的。这一句让还没跑的都跑起来
    call(bus, "/Scripting", "Scripting", "start", None).map(drop)
}

fn unload(bus: &DBusConnection) -> Result<(), String> {
    call(
        bus,
        "/Scripting",
        "Scripting",
        "unloadScript",
        Some((NAME,).to_variant()),
    )
    .map(drop)
}

fn script_path() -> PathBuf {
    glib::user_runtime_dir().join(format!("{NAME}.js"))
}

fn call(
    bus: &DBusConnection,
    path: &str,
    interface: &str,
    method: &str,
    values: Option<Variant>,
) -> Result<Variant, String> {
    ask(
        bus,
        path,
        &format!("org.kde.kwin.{interface}"),
        method,
        values,
    )
}

fn ask(
    bus: &DBusConnection,
    path: &str,
    interface: &str,
    method: &str,
    values: Option<Variant>,
) -> Result<Variant, String> {
    bus.call_sync(
        Some(KWIN),
        path,
        interface,
        method,
        values.as_ref(),
        None,
        DBusCallFlags::NO_AUTO_START,
        PATIENCE,
        gio::Cancellable::NONE,
    )
    .map_err(reason)
}

fn reason(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_the_script_says_of_the_windows_is_read() {
        let windows =
            read(r#"[{"id":"{a}","x":10,"y":-20,"width":300.5,"height":200,"full":false}]"#);
        let expected = DeskWindow {
            id: "{a}".into(),
            x: 10.0,
            y: -20.0,
            width: 300.5,
            height: 200.0,
            full: false,
        };
        assert_eq!(windows.unwrap(), [expected]);
    }
}
