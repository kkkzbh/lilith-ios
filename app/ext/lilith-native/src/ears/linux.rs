//! 设备醒没醒：显示器的音箱看 PipeWire 说它在不在放；蓝牙的在 PipeWire 里早就说在放了，要看 BlueZ 说接通了没有。

use std::{
    collections::HashMap,
    sync::{
        Mutex, PoisonError,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

use gio::{BusType, DBusCallFlags, DBusConnection, glib::Variant};
use tokio::sync::oneshot;

use crate::sound::{Now, Sink, Sound};

/// 各要多久。
struct Pace {
    /// 隔多久看一次接通了没有。
    look: Duration,
    /// 最多等多久。
    longest: Duration,
    /// 接通之后，耳机自己从静音恢复还要一小会儿，电脑看不到。
    settle: Duration,
    /// 最后一次叫它之后，让它再醒着多久。
    awake: Duration,
}

const PACE: Pace = Pace {
    look: Duration::from_millis(40),
    longest: Duration::from_secs(4),
    settle: Duration::from_millis(300),
    awake: Duration::from_secs(30),
};

/// 听得见了就回一声。
type Asked = oneshot::Sender<()>;

/// 醒着的这一阵由一条线程管，之后它就结束。
static WAKING: Mutex<Option<Sender<Asked>>> = Mutex::new(None);

pub async fn wake() {
    // 正好赶上那条线程要结束时，没有人回；再叫一次就是新的线程
    while ask().await.is_err() {}
}

fn ask() -> oneshot::Receiver<()> {
    let (asked, answer) = oneshot::channel();
    let mut waking = WAKING.lock().unwrap_or_else(PoisonError::into_inner);
    // 那条线程已经结束了的，原样退回来
    let asked = match &*waking {
        Some(running) => running.send(asked).err().map(|unsent| unsent.0),
        None => Some(asked),
    };
    if let Some(asked) = asked {
        let (sender, asking) = channel();
        let _ = sender.send(asked);
        *waking = Some(sender);
        thread::Builder::new()
            .name("ears".into())
            .spawn(move || serve(System::default(), &asking, &PACE))
            .expect("开得了线程");
    }
    answer
}

/// 怎么看设备、怎么放那段听不见的声音；测试时换成假的。
trait Hearing {
    /// 现在用的设备；看不出来时为 `None`。
    fn sink(&mut self) -> Option<Sink>;
    /// 这个地址的蓝牙设备接通了没有。
    fn linked(&mut self, address: &str) -> bool;
    /// 开始放听不见的声音，放手就停。
    fn hum(&mut self);
}

/// 有人叫就叫醒设备，最后一次叫过后再醒一阵。等的工夫里又叫的，一起回。
fn serve(mut hearing: impl Hearing, asking: &Receiver<Asked>, pace: &Pace) {
    let mut until = Instant::now() + pace.awake;
    // 等到头也没说接通的设备：正在打电话的耳机就一直不说，不再为它干等
    let mut mute = None;
    loop {
        let left = until.saturating_duration_since(Instant::now());
        match asking.recv_timeout(left) {
            Ok(asked) => {
                rouse(&mut hearing, pace, &mut mute);
                for asked in std::iter::once(asked).chain(asking.try_iter()) {
                    let _ = asked.send(());
                }
                until = Instant::now() + pace.awake;
            }
            Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => return,
        }
    }
}

/// 叫醒现在用的设备，听得见了才返回；`mute` 是等到头也没说接通的那个的名字。
fn rouse(hearing: &mut impl Hearing, pace: &Pace, mute: &mut Option<String>) {
    // 直接插在电脑上的音箱和耳机不会睡着
    let sleeps = |sink: &Sink| sink.bluetooth.is_some() || sink.name.contains("hdmi");
    let Some(sink) = hearing.sink().filter(sleeps) else {
        return;
    };
    let already = awake(hearing);
    hearing.hum();
    if already || mute.as_ref() == Some(&sink.name) {
        return;
    }
    let from = Instant::now();
    while !awake(hearing) {
        if from.elapsed() >= pace.longest {
            log::info!("听声音的设备一直没说接通");
            *mute = Some(sink.name);
            return;
        }
        thread::sleep(pace.look);
    }
    log::info!("叫醒听声音的设备用了 {} 毫秒", from.elapsed().as_millis());
    thread::sleep(pace.settle);
}

/// 看不出接没接通时不干等。
fn awake(hearing: &mut impl Hearing) -> bool {
    match hearing.sink() {
        Some(Sink {
            bluetooth: Some(address),
            ..
        }) => hearing.linked(&address),
        sink => sink.is_none_or(|sink| sink.running),
    }
}

/// 真的设备。
#[derive(Default)]
struct System {
    line: Option<(Sound, Receiver<Now>)>,
    now: Now,
    bus: Option<DBusConnection>,
}

/// 刚连上时等声音系统说清楚有什么，最多等多久。
const FIRST: Duration = Duration::from_secs(1);

impl Hearing for System {
    fn sink(&mut self) -> Option<Sink> {
        let first = self.line.is_none();
        let (_, told) = self.line.get_or_insert_with(|| {
            let (tell, told) = channel();
            let sound = Sound::listen(move |now| drop(tell.send(now)));
            (sound, told)
        });
        if first {
            self.now = told.recv_timeout(FIRST).unwrap_or_default();
        }
        if let Some(now) = told.try_iter().last() {
            self.now = now;
        }
        self.now.sink.clone()
    }

    fn linked(&mut self, address: &str) -> bool {
        let bus = match &self.bus {
            Some(bus) => bus,
            None => match gio::bus_get_sync(BusType::System, gio::Cancellable::NONE) {
                Ok(bus) => self.bus.insert(bus),
                Err(_) => return true,
            },
        };
        let objects = bus.call_sync(
            Some("org.bluez"),
            "/",
            "org.freedesktop.DBus.ObjectManager",
            "GetManagedObjects",
            None,
            None,
            DBusCallFlags::NO_AUTO_START,
            1_000,
            gio::Cancellable::NONE,
        );
        objects.map_or(true, |objects| streaming(&objects, address))
    }

    fn hum(&mut self) {
        if let Some((sound, _)) = &self.line {
            sound.hum();
        }
    }
}

type Objects = HashMap<String, HashMap<String, HashMap<String, Variant>>>;

/// BlueZ 说到这个地址的设备的声音正通着。
fn streaming(objects: &Variant, address: &str) -> bool {
    let device = format!("/dev_{}", address.replace(':', "_"));
    let Some((objects,)) = read(objects) else {
        return true;
    };
    objects.into_iter().any(|(path, interfaces)| {
        let state = interfaces
            .get("org.bluez.MediaTransport1")
            .and_then(|transport| transport.get("State"))
            .and_then(Variant::str);
        path.contains(&device) && state == Some("active")
    })
}

fn read(objects: &Variant) -> Option<(Objects,)> {
    // 路径在 D-Bus 上另有一种类型，读成文字
    let all = objects.try_child_value(0)?;
    let mut read = Objects::new();
    for entry in all.iter() {
        let path = entry.try_child_value(0)?.str()?.to_owned();
        read.insert(path, entry.try_child_value(1)?.get()?);
    }
    Some((read,))
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering::SeqCst},
    };

    use gio::glib;

    use super::*;

    /// 放出声音 `after` 之后才接通的设备。
    struct Device {
        sink: Sink,
        after: Duration,
        humming: Option<Instant>,
        /// 正放着听不见的声音。
        heard: Arc<AtomicBool>,
    }

    impl Device {
        fn new(sink: Sink, after: Duration) -> Self {
            Self {
                sink,
                after,
                humming: None,
                heard: Arc::default(),
            }
        }

        fn connected(&self) -> bool {
            self.sink.running
                || self
                    .humming
                    .is_some_and(|from| from.elapsed() >= self.after)
        }
    }

    impl Hearing for Device {
        fn sink(&mut self) -> Option<Sink> {
            let running = self.sink.bluetooth.is_some() || self.connected();
            Some(Sink {
                running,
                ..self.sink.clone()
            })
        }

        fn linked(&mut self, _: &str) -> bool {
            self.connected()
        }

        fn hum(&mut self) {
            self.humming.get_or_insert_with(Instant::now);
            self.heard.store(true, SeqCst);
        }
    }

    impl Drop for Device {
        fn drop(&mut self) {
            self.heard.store(false, SeqCst);
        }
    }

    const PACE: Pace = Pace {
        look: Duration::from_millis(1),
        longest: Duration::from_millis(400),
        settle: Duration::from_millis(20),
        awake: Duration::from_millis(300),
    };

    fn headphones(running: bool) -> Sink {
        Sink {
            name: "bluez_output.1".into(),
            running,
            bluetooth: Some("AA:BB".into()),
        }
    }

    fn named(name: &str) -> Sink {
        Sink {
            name: name.into(),
            ..Sink::default()
        }
    }

    fn heard_after(mut device: Device) -> (Duration, bool) {
        let from = Instant::now();
        rouse(&mut device, &PACE, &mut None);
        (from.elapsed(), device.humming.is_some())
    }

    #[test]
    fn she_speaks_once_the_sleeping_device_has_connected() {
        for sink in [headphones(false), named("pci.hdmi-stereo")] {
            for after in [30, 120].map(Duration::from_millis) {
                let (waited, hummed) = heard_after(Device::new(sink.clone(), after));
                assert!(hummed && waited >= after + PACE.settle, "{waited:?}");
            }
        }
    }

    #[test]
    fn what_is_awake_or_never_sleeps_is_not_waited_for() {
        let slow = Duration::from_secs(60);
        for (sink, hums) in [(headphones(true), true), (named("analog-stereo"), false)] {
            let (waited, hummed) = heard_after(Device::new(sink, slow));
            assert!(waited < PACE.settle, "{waited:?}");
            assert_eq!(hummed, hums);
        }
    }

    #[test]
    fn she_speaks_anyway_when_the_headphones_never_connect() {
        let never = Device::new(headphones(false), Duration::from_secs(60));
        let (waited, _) = heard_after(never);
        assert!(
            waited >= PACE.longest && waited < PACE.longest * 4,
            "{waited:?}"
        );
    }

    #[test]
    fn headphones_that_never_connect_hold_her_up_only_once() {
        let never = Device::new(headphones(false), Duration::from_secs(60));
        let (sender, asking) = channel();
        let serving = thread::spawn(move || serve(never, &asking, &PACE));
        let from = Instant::now();
        let call = || {
            let (asked, answer) = oneshot::channel();
            sender.send(asked).unwrap();
            answer
        };
        let together: Vec<_> = (0..5).map(|_| call()).collect();
        for answer in together {
            answer.blocking_recv().unwrap();
        }
        call().blocking_recv().unwrap();
        assert!(from.elapsed() < PACE.longest * 2, "{:?}", from.elapsed());
        drop(sender);
        serving.join().unwrap();
    }

    #[test]
    fn the_headphones_stay_awake_for_a_while_after_the_last_call() {
        let device = Device::new(headphones(false), Duration::ZERO);
        let heard = device.heard.clone();
        let (sender, asking) = channel();
        let serving = thread::spawn(move || serve(device, &asking, &PACE));
        let mut last = Instant::now();
        for _ in 0..3 {
            thread::sleep(PACE.awake / 2);
            let (asked, answer) = oneshot::channel();
            last = Instant::now();
            sender.send(asked).unwrap();
            answer.blocking_recv().unwrap();
            assert!(heard.load(SeqCst));
        }
        serving.join().unwrap();
        assert!(last.elapsed() >= PACE.awake);
        assert!(!heard.load(SeqCst));
    }

    #[test]
    fn bluetooth_sound_is_through_only_when_the_transport_of_that_device_is_active() {
        let objects = |state: &str| {
            let text = format!(
                "({{objectpath '/org/bluez/hci0/dev_AA_BB/sep1/fd0': \
                 {{'org.bluez.MediaTransport1': {{'State': <'{state}'>}}}}}},)"
            );
            Variant::parse(
                Some(glib::VariantTy::new("(a{oa{sa{sv}}})").unwrap()),
                &text,
            )
            .unwrap()
        };
        assert!(streaming(&objects("active"), "AA:BB"));
        assert!(!streaming(&objects("idle"), "AA:BB"));
        assert!(!streaming(&objects("active"), "CC:DD"));
    }
}
