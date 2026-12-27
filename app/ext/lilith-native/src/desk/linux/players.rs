//! 哪些播放器正在放东西。播放器都在 D-Bus 上报自己（MPRIS）：开了、关了、换了状态就都重新问一遍，没有回答的不耽误别的。

use std::{cell::Cell, rc::Rc};

use gio::{
    DBusCallFlags, DBusConnection, DBusSignalFlags, SignalSubscription,
    glib::{MainContext, Variant, variant::ToVariant},
};

const PREFIX: &str = "org.mpris.MediaPlayer2";
const PATH: &str = "/org/mpris/MediaPlayer2";
const BUS: &str = "org.freedesktop.DBus";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
/// 等一个播放器回答最多等多久（毫秒）。
const PATIENCE: i32 = 2_000;

/// 一直听着，在放的变了就叫 `tell`，给的是它们的启动项的名字。放手就不听了。要在有自己的主循环的线程里用。
pub fn follow(
    bus: &DBusConnection,
    tell: impl Fn(Vec<String>) + 'static,
) -> [SignalSubscription; 2] {
    let tell = Rc::new(tell);
    // 问的工夫里又变了，先问的那次不算
    let turn = Rc::new(Cell::new(0_u64));
    let ask = {
        let bus = bus.clone();
        move || {
            turn.set(turn.get() + 1);
            let (bus, tell, turn, mine) = (bus.clone(), tell.clone(), turn.clone(), turn.get());
            MainContext::ref_thread_default().spawn_local(async move {
                let playing = playing(&bus).await;
                if turn.get() == mine {
                    tell(playing);
                }
            });
        }
    };
    ask();
    let changed = bus.subscribe_to_signal(
        None,
        Some(PROPERTIES),
        Some("PropertiesChanged"),
        Some(PATH),
        None,
        DBusSignalFlags::NONE,
        {
            let ask = ask.clone();
            move |_| ask()
        },
    );
    let opened = bus.subscribe_to_signal(
        Some(BUS),
        Some(BUS),
        Some("NameOwnerChanged"),
        None,
        Some(PREFIX),
        DBusSignalFlags::MATCH_ARG0_NAMESPACE,
        move |_| ask(),
    );
    [changed, opened]
}

async fn playing(bus: &DBusConnection) -> Vec<String> {
    let names = call(bus, BUS, "/org/freedesktop/DBus", BUS, "ListNames", None).await;
    let names = names.and_then(|names| names.get::<(Vec<String>,)>());
    let players = names.into_iter().flat_map(|(names,)| names);
    let players: Vec<_> = players
        .filter(|name| name.starts_with(PREFIX))
        .map(|name| {
            let bus = bus.clone();
            MainContext::ref_thread_default().spawn_local(async move {
                let player = format!("{PREFIX}.Player");
                let status = property(&bus, &name, &player, "PlaybackStatus").await?;
                if status != "Playing" {
                    return None;
                }
                let entry = property(&bus, &name, PREFIX, "DesktopEntry").await;
                let named = || name.get(PREFIX.len() + 1..).map(String::from);
                entry.filter(|entry| !entry.is_empty()).or_else(named)
            })
        })
        .collect();
    let mut playing = Vec::new();
    for player in players {
        playing.extend(player.await.ok().flatten());
    }
    playing
}

async fn property(
    bus: &DBusConnection,
    player: &str,
    interface: &str,
    name: &str,
) -> Option<String> {
    let which = (interface, name).to_variant();
    let (value,) = call(bus, player, PATH, PROPERTIES, "Get", Some(which))
        .await?
        .get::<(Variant,)>()?;
    value.get()
}

/// 没有回答时为 `None`：播放器刚好关了，或者没有这一项。
async fn call(
    bus: &DBusConnection,
    to: &str,
    path: &str,
    interface: &str,
    method: &str,
    values: Option<Variant>,
) -> Option<Variant> {
    bus.call_future(
        Some(to),
        path,
        interface,
        method,
        values.as_ref(),
        None,
        DBusCallFlags::NO_AUTO_START,
        PATIENCE,
    )
    .await
    .ok()
}
