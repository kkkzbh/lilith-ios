//! Linux 上由 Wayland 的桌面说对方有没有在用（ext-idle-notify）。单独连一条，平时睡着，桌面有话说才醒。

use std::thread;

use wayland_client::{
    Connection, Dispatch, Proxy, QueueHandle, delegate_noop,
    globals::{GlobalListContents, registry_queue_init},
    protocol::{
        wl_registry::{self, WlRegistry},
        wl_seat::WlSeat,
    },
};
use wayland_protocols::ext::idle_notify::v1::client::{
    ext_idle_notification_v1::{self, ExtIdleNotificationV1},
    ext_idle_notifier_v1::ExtIdleNotifierV1,
};

use super::Whereabouts;

/// 键盘鼠标停了多久算离开（毫秒）。
const AWAY_AFTER: u32 = 60_000;

/// 一直听着，对方离开和回来时叫 `tell`；桌面不支持，或者连接断了，就是说不上来。
pub fn follow(tell: impl Fn(Whereabouts) + Send + 'static) {
    thread::spawn(move || {
        let desk = Desk::new(tell);
        let error = match Connection::connect_to_env() {
            Ok(connection) => listen(&connection, desk),
            Err(error) => error.to_string(),
        };
        log::info!("桌面说不上对方在不在：{error}");
    });
}

/// 听到连接断了为止，返回原因。
fn listen(connection: &Connection, mut desk: Desk) -> String {
    let Err(error) = hear(connection, &mut desk);
    desk.now(Whereabouts::Unsupported);
    error.to_string()
}

fn hear(
    connection: &Connection,
    desk: &mut Desk,
) -> Result<std::convert::Infallible, Box<dyn std::error::Error>> {
    let (globals, mut queue) = registry_queue_init::<Desk>(connection)?;
    let handle = queue.handle();
    let seat: WlSeat = globals.bind(&handle, 1..=1, ())?;
    let notifier: ExtIdleNotifierV1 = globals.bind(&handle, 1..=2, ())?;
    let ask = || notifier.get_idle_notification(AWAY_AFTER, &seat, &handle, Told::Idle);
    let mut idle = ask();
    if notifier.version() >= 2 {
        notifier.get_input_idle_notification(AWAY_AFTER, &seat, &handle, Told::Input);
    }
    desk.now(Whereabouts::Here);
    loop {
        queue.blocking_dispatch(desk)?;
        // 离开以后才有程序不让桌面算空闲的，那一份通知就不再说人回来了：重新要一份
        if std::mem::take(&mut desk.stuck) {
            idle.destroy();
            idle = ask();
        }
    }
}

/// 桌面说的两种停下来：`Idle` 在放视频、开会时（有程序不让桌面算空闲）不算；`Input` 只看键盘鼠标。
#[derive(Clone, Copy)]
enum Told {
    Idle,
    Input,
}

struct Desk {
    tell: Box<dyn Fn(Whereabouts)>,
    away: bool,
    /// 键盘鼠标又动了，桌面却还没说人回来了。
    stuck: bool,
}

impl Desk {
    fn new(tell: impl Fn(Whereabouts) + 'static) -> Self {
        Self {
            tell: Box::new(tell),
            away: false,
            stuck: false,
        }
    }

    fn now(&mut self, whereabouts: Whereabouts) {
        self.away = whereabouts == Whereabouts::Away;
        (self.tell)(whereabouts);
    }
}

impl Dispatch<ExtIdleNotificationV1, Told> for Desk {
    fn event(
        desk: &mut Self,
        _: &ExtIdleNotificationV1,
        event: <ExtIdleNotificationV1 as Proxy>::Event,
        told: &Told,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        use ext_idle_notification_v1::Event::{Idled, Resumed};
        match (told, event) {
            (Told::Idle, Idled) => desk.now(Whereabouts::Away),
            (Told::Idle, Resumed) if desk.away => {
                desk.stuck = false;
                desk.now(Whereabouts::Here);
            }
            (Told::Input, Resumed) if desk.away => {
                desk.stuck = true;
                desk.now(Whereabouts::Here);
            }
            _ => {}
        }
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for Desk {
    fn event(
        _: &mut Self,
        _: &WlRegistry,
        _: wl_registry::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

delegate_noop!(Desk: ignore WlSeat);
delegate_noop!(Desk: ExtIdleNotifierV1);

#[cfg(test)]
mod tests {
    use std::{
        os::unix::net::UnixStream,
        sync::{Arc, mpsc::channel},
        time::{Duration, Instant},
    };

    use wayland_protocols::ext::idle_notify::v1::server::{
        ext_idle_notification_v1::ExtIdleNotificationV1 as Notification,
        ext_idle_notifier_v1::{self as notifier, ExtIdleNotifierV1 as Notifier},
    };
    use wayland_server::{
        Client, DataInit, Dispatch, Display, DisplayHandle, GlobalDispatch, New, Resource,
        protocol::wl_seat::WlSeat as Seat,
    };

    use super::*;

    /// 假的桌面，记下要听哪些、停多久算离开。
    #[derive(Default)]
    struct Fake {
        idle: Vec<(Notification, u32)>,
        input: Option<Notification>,
    }

    impl<R: Resource + 'static> GlobalDispatch<R, ()> for Fake
    where
        Fake: Dispatch<R, ()>,
    {
        fn bind(
            _: &mut Self,
            _: &DisplayHandle,
            _: &Client,
            asked: New<R>,
            _: &(),
            init: &mut DataInit<'_, Self>,
        ) {
            init.init(asked, ());
        }
    }

    impl Dispatch<Notifier, ()> for Fake {
        fn request(
            fake: &mut Self,
            _: &Client,
            _: &Notifier,
            request: notifier::Request,
            _: &(),
            _: &DisplayHandle,
            init: &mut DataInit<'_, Self>,
        ) {
            match request {
                notifier::Request::GetIdleNotification { id, timeout, .. } => {
                    fake.idle.push((init.init(id, ()), timeout));
                }
                notifier::Request::GetInputIdleNotification { id, .. } => {
                    fake.input = Some(init.init(id, ()));
                }
                _ => {}
            }
        }
    }

    /// 收到了也不用做什么的请求。
    macro_rules! ignored {
        ($interface:ty) => {
            impl Dispatch<$interface, ()> for Fake {
                fn request(
                    _: &mut Self,
                    _: &Client,
                    _: &$interface,
                    _: <$interface as Resource>::Request,
                    _: &(),
                    _: &DisplayHandle,
                    _: &mut DataInit<'_, Self>,
                ) {
                }
            }
        };
    }
    ignored!(Notification);
    ignored!(Seat);

    fn connect() -> (Display<Fake>, impl Fn() -> Whereabouts) {
        let display = Display::<Fake>::new().unwrap();
        let (ours, theirs) = UnixStream::pair().unwrap();
        display
            .handle()
            .insert_client(theirs, Arc::new(()))
            .unwrap();
        let (told, telling) = channel();
        thread::spawn(move || {
            let connection = Connection::from_socket(ours).unwrap();
            let desk = Desk::new(move |now| told.send(now).unwrap());
            listen(&connection, desk);
        });
        let next = move || telling.recv_timeout(Duration::from_secs(5)).unwrap();
        (display, next)
    }

    /// 桌面处理收到的请求，直到 `done` 有结果。
    fn serve<T>(
        display: &mut Display<Fake>,
        fake: &mut Fake,
        done: impl Fn(&Fake) -> Option<T>,
    ) -> T {
        let started = Instant::now();
        loop {
            display.dispatch_clients(fake).unwrap();
            display.flush_clients().unwrap();
            if let Some(done) = done(fake) {
                return done;
            }
            assert!(started.elapsed() < Duration::from_secs(5), "没有等到请求");
            thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn the_desktop_tells_when_nobody_is_there_and_when_they_are_back() {
        let (mut display, next) = connect();
        display.handle().create_global::<Fake, Seat, ()>(1, ());
        display.handle().create_global::<Fake, Notifier, ()>(1, ());
        let (notification, after) = serve(&mut display, &mut Fake::default(), |fake| {
            fake.idle.first().cloned()
        });
        assert_eq!(after, AWAY_AFTER);
        assert_eq!(next(), Whereabouts::Here);
        notification.idled();
        display.flush_clients().unwrap();
        assert_eq!(next(), Whereabouts::Away);
        notification.resumed();
        display.flush_clients().unwrap();
        assert_eq!(next(), Whereabouts::Here);
        drop((notification, display));
        assert_eq!(next(), Whereabouts::Unsupported, "桌面没了");
    }

    /// 离开以后有视频开始放，桌面就不再说人回来了；键盘鼠标一动还是知道，之后也还知道又离开了。
    #[test]
    fn coming_back_is_noticed_while_a_video_keeps_the_desktop_from_idling() {
        let (mut display, next) = connect();
        display.handle().create_global::<Fake, Seat, ()>(1, ());
        display.handle().create_global::<Fake, Notifier, ()>(2, ());
        let mut fake = Fake::default();
        let (idle, input) = serve(&mut display, &mut fake, |fake| {
            Some((fake.idle.first()?.0.clone(), fake.input.clone()?))
        });
        assert_eq!(next(), Whereabouts::Here);
        idle.idled();
        input.idled();
        display.flush_clients().unwrap();
        assert_eq!(next(), Whereabouts::Away);
        input.resumed();
        display.flush_clients().unwrap();
        assert_eq!(next(), Whereabouts::Here);
        let again = serve(&mut display, &mut fake, |fake| {
            fake.idle.get(1).map(|(again, _)| again.clone())
        });
        assert!(!idle.is_alive(), "旧的那份不要了");
        again.idled();
        display.flush_clients().unwrap();
        assert_eq!(next(), Whereabouts::Away);
    }

    #[test]
    fn a_desktop_that_cannot_tell_is_not_taken_for_someone_there() {
        let (mut display, next) = connect();
        display.handle().create_global::<Fake, Seat, ()>(1, ());
        let told = thread::spawn(next);
        serve(&mut display, &mut Fake::default(), |_| {
            told.is_finished().then_some(())
        });
        assert_eq!(told.join().unwrap(), Whereabouts::Unsupported);
    }
}
