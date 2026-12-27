//! 向 KWin 要一个窗口的画面，送进 PipeWire，放手就不要了。
//!
//! KWin 只答应启动项里登记过的程序，见 `nsh.json` 的 `linux.desktopEntry`；没装上、直接运行的开发版要不到。

use std::os::fd::AsRawFd;

use gio::glib::{ControlFlow, IOCondition, MainContext, Priority, Source};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use wayland_client::{
    Connection, Dispatch, QueueHandle,
    globals::{GlobalListContents, registry_queue_init},
    protocol::wl_registry::{self, WlRegistry},
};
use wayland_protocols_plasma::screencast::v1::client::{
    zkde_screencast_stream_unstable_v1::{Event, ZkdeScreencastStreamUnstableV1 as Stream},
    zkde_screencast_unstable_v1::{
        self as screencast, Pointer, ZkdeScreencastUnstableV1 as Screencast,
    },
};

/// 见本模块说明。要在有自己的主循环的线程里用。
pub struct Screen {
    told: UnboundedReceiver<Event>,
    listening: Source,
}

struct Tell(UnboundedSender<Event>);

impl Screen {
    pub fn of(window: &str) -> Result<Self, String> {
        let reason = |error: &dyn std::fmt::Display| error.to_string();
        let connection = Connection::connect_to_env().map_err(|error| reason(&error))?;
        let (globals, mut queue) =
            registry_queue_init::<Tell>(&connection).map_err(|error| reason(&error))?;
        let handle = queue.handle();
        let screencast: Screencast = (globals.bind(&handle, 1..=4, ()))
            .map_err(|error| format!("KWin 没有开放窗口的画面：{error}"))?;
        screencast.stream_window(window.into(), Pointer::Hidden.into(), &handle, ());
        queue.flush().map_err(|error| reason(&error))?;
        let (sender, told) = unbounded_channel();
        let mut tell = Tell(sender);
        let fd = connection.backend().poll_fd().as_raw_fd();
        let ready = move |_, _| {
            // 断了的话，丢掉这里的 `tell`，那一头就知道了
            let read = queue.prepare_read().map_or(Ok(0), |reading| reading.read());
            match (read, queue.dispatch_pending(&mut tell)) {
                (Ok(_), Ok(_)) if queue.flush().is_ok() => ControlFlow::Continue,
                _ => ControlFlow::Break,
            }
        };
        let listening =
            glib_unix::fd_source_new(fd, IOCondition::IN, None, Priority::DEFAULT, ready);
        listening.attach(Some(&MainContext::ref_thread_default()));
        Ok(Self { told, listening })
    }

    /// 画面有了，返回它在 PipeWire 里的编号。
    pub async fn shown(&mut self) -> Result<u32, String> {
        match self.next().await? {
            Event::Created { node } => Ok(node),
            Event::Failed { error } => Err(error),
            _ => Err("窗口已经关了".into()),
        }
    }

    /// 等窗口关掉。
    pub async fn closed(&mut self) -> Result<(), String> {
        while !matches!(self.next().await?, Event::Closed) {}
        Ok(())
    }

    async fn next(&mut self) -> Result<Event, String> {
        let told = self.told.recv().await;
        told.ok_or_else(|| "和 KWin 的连接断了".into())
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        self.listening.destroy();
    }
}

impl Dispatch<Stream, ()> for Tell {
    fn event(
        tell: &mut Self,
        _: &Stream,
        event: Event,
        (): &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        let _ = tell.0.send(event);
    }
}

impl Dispatch<Screencast, ()> for Tell {
    fn event(
        _: &mut Self,
        _: &Screencast,
        _: screencast::Event,
        (): &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for Tell {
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
