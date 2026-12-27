//! 从 PipeWire 取游戏窗口的画面和它自己放的声音，压低它的声音。画面的来源由客户端向 KWin 要好，这里只管接。

mod duck;
mod screen;
mod sound;
mod streams;

use std::{
    cell::Cell,
    error::Error,
    io::{ErrorKind, Write},
    process::{Child, ChildStdin, Command, Stdio},
    rc::Rc,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};

use pipewire::{
    context::ContextRc,
    core::{CoreRc, PW_ID_CORE},
    main_loop::MainLoopRc,
};

use crate::{FRAMES_PER_SECOND, picture::Frame, senses::Moment};
use duck::DUCK_DB;
pub use duck::duck;

/// 开始压低后过这么久，录到的才全是压低了的。
const DUCKED: Duration = Duration::from_millis(400);

/// 正在看的一个窗口。
pub struct Live {
    now: Arc<Mutex<Now>>,
    began: Instant,
    ducker: Child,
    ducking: Arc<Mutex<Option<ChildStdin>>>,
}

/// 从别处管着正在看的窗口。她已经出声了才说要压低，等不到下一眼。
#[derive(Clone)]
pub struct Remote {
    now: Arc<Mutex<Now>>,
    ducking: Arc<Mutex<Option<ChildStdin>>>,
}

/// 到这一刻为止收到的。
#[derive(Default)]
struct Now {
    frame: Option<Arc<Frame>>,
    heard: Vec<i16>,
    /// 游戏的音量滑块把声音改了多少分贝，静音时为 `None`。
    slider: Option<f64>,
    /// 对方动过滑块。
    touched: bool,
    /// 从什么时候起压低着。
    ducked_at: Option<Instant>,
    /// 画面没有了，和为什么；窗口关掉的没有原因。
    ended: Option<Option<String>>,
}

fn locked<T>(shared: &Mutex<T>) -> MutexGuard<'_, T> {
    shared.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Live {
    /// `screen` 是画面在 PipeWire 里的编号，`pid` 是游戏的进程号。
    pub fn open(screen: u32, pid: u32) -> Result<Self, Box<dyn Error + Send + Sync>> {
        let now = Arc::new(Mutex::new(Now {
            slider: Some(0.0),
            ..Now::default()
        }));
        let telling = now.clone();
        thread::spawn(move || {
            let watched = watch(screen, pid, &telling);
            let why = watched.err().map(|error| error.to_string());
            locked(&telling).ended.get_or_insert(why);
        });
        let mut ducker = Command::new(std::env::current_exe()?)
            .args(["duck", &pid.to_string()])
            .stdin(Stdio::piped())
            .spawn()?;
        let ducking = Arc::new(Mutex::new(ducker.stdin.take()));
        Ok(Self {
            now,
            began: Instant::now(),
            ducker,
            ducking,
        })
    }

    pub fn remote(&self) -> Remote {
        Remote {
            now: self.now.clone(),
            ducking: self.ducking.clone(),
        }
    }

    /// 录到的声音被压低了多少分贝。
    pub fn ducked(&self) -> f64 {
        let at = locked(&self.now).ducked_at;
        let full = at.is_some_and(|at| at.elapsed() >= DUCKED);
        if full { DUCK_DB } else { 0.0 }
    }

    /// 等到下一眼。画面不动时 KWin 不送新的，还用上一帧，时间照常往前走；没有画面了就是 `None`。
    pub fn next(&mut self) -> Result<Option<Moment>, String> {
        let step = Duration::from_secs(1) / FRAMES_PER_SECOND;
        loop {
            thread::sleep(step);
            let mut now = locked(&self.now);
            if let Some(why) = now.ended.take() {
                return why.map_or(Ok(None), Err);
            }
            let Some(frame) = now.frame.clone() else {
                continue;
            };
            // 他动了滑块，压低就不作数了
            if std::mem::take(&mut now.touched) {
                now.ducked_at = None;
            }
            let lowered = if now.ducked_at.is_some() {
                DUCK_DB
            } else {
                0.0
            };
            return Ok(Some(Moment {
                now: self.began.elapsed().as_secs_f64(),
                frame,
                heard: std::mem::take(&mut now.heard),
                gain: now.slider.map(|slider| slider - lowered),
            }));
        }
    }
}

impl Remote {
    /// 压低游戏的声音，或者放回来。
    pub fn duck(&self, on: bool) {
        if let Some(input) = &mut *locked(&self.ducking) {
            let _ = input.write_all(if on { b"down\n" } else { b"up\n" });
        }
        locked(&self.now).ducked_at = on.then(Instant::now);
    }

    /// 不看了。
    pub fn stop(&self) {
        locked(&self.now).ended.get_or_insert(None);
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        // 管道一断，它把声音放回来再退出
        drop(locked(&self.ducking).take());
        let _ = self.ducker.wait();
    }
}

/// 和 PipeWire 断开了。别的错误只是一件事没做成，例如正要问的那条声音刚好没了，不用管。
fn disconnected(id: u32, result: i32) -> bool {
    let why = std::io::Error::from_raw_os_error(-result);
    id == PW_ID_CORE && why.kind() == ErrorKind::BrokenPipe
}

/// 听着画面和声音，画面没有了才返回。
fn watch(screen: u32, pid: u32, now: &Arc<Mutex<Now>>) -> Result<(), Box<dyn Error + Send + Sync>> {
    let turning = turning()?;
    let core = connect(&turning)?;
    let _broken = core
        .add_listener_local()
        .error({
            let (turning, now) = (turning.clone(), now.clone());
            move |id, _, result, message| {
                if disconnected(id, result) {
                    locked(&now).ended = Some(Some(format!("PipeWire 断开了：{message}")));
                    turning.quit();
                }
            }
        })
        .register();
    let screen = screen::follow(&core, &turning, screen, now.clone())?;
    let _sound = sound::follow(&core, pid, now.clone())?;
    // 现在有的都说过一遍了，还没找到的就是已经没有了，例如窗口刚好关掉
    let found = Rc::new(Cell::new(false));
    let _listed = core
        .add_listener_local()
        .done({
            let (turning, found) = (turning.clone(), found.clone());
            move |_, _| {
                found.set(true);
                turning.quit();
            }
        })
        .register();
    core.sync(0)?;
    turning.run();
    if found.get() && screen.found() {
        turning.run();
    }
    Ok(())
}

fn turning() -> Result<MainLoopRc, pipewire::Error> {
    pipewire::init();
    MainLoopRc::new(None)
}

fn connect(turning: &MainLoopRc) -> Result<CoreRc, pipewire::Error> {
    ContextRc::new(turning, None)?.connect_rc(None)
}

/// 听着的一样东西。先放手的是听的那一头：它要从被听的里面把自己摘下来，那时东西还得在。字段按先后放手。
struct Listened<Listener, Subject> {
    _listener: Listener,
    subject: Subject,
}
