//! 她说话时压低游戏的声音，说完放回来。
//!
//! 不动音量滑块。滑块的值系统会按程序记住：压低的时候游戏正好退出，以后每次打开都会很小声；对方这时去调音量，也会和这里
//! 互相覆盖。PipeWire 另有一个实际的响度，滑块上看不到，系统也不记，把滑块的值重写一遍就恢复原样；压低时对方动了滑块，
//! 自然以滑块为准。
//!
//! 单独一个进程，标准输入每行一个要求：`down` 压低，`up` 放回来。看游戏的那个不管怎么退出，管道一断这里就把声音放回来。

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    error::Error,
    io::BufRead,
    rc::Rc,
    thread,
    time::{Duration, Instant},
};

use pipewire::{
    channel::channel,
    loop_::{Signal, Timeout},
};

use super::{
    connect, disconnected,
    streams::{self, Streams, Volume},
    turning,
};

/// 压低多少分贝：配音还听得见，又盖不住她。
pub const DUCK_DB: f64 = 12.0;
/// 分几步变，隔多久一步；压得快，才不会盖住她的第一个字，放回来慢一点才不突兀。
const STEPS: u8 = 4;
const DOWN: Duration = Duration::from_millis(20);
const UP: Duration = Duration::from_millis(50);

#[derive(Clone, Copy, PartialEq)]
enum Order {
    Down,
    Up,
    End,
}

#[derive(Default)]
struct Ducking {
    /// 现在低了几步。
    step: u8,
    /// 压低着的各路声音，和那时滑块的值；对方动过滑块的是 `None`，这一次不再碰它。
    lowered: HashMap<u32, Option<Vec<f32>>>,
}

impl Ducking {
    /// 滑块动了的不再碰；压低着的时候新放出来的，马上也压低。
    fn look(&mut self, streams: &Streams) {
        let playing = streams.ours();
        self.lowered
            .retain(|id, _| playing.iter().any(|(one, _)| one == id));
        for (id, playing) in playing {
            match self.lowered.get_mut(&id) {
                Some(at) if at.as_ref().is_some_and(|at| *at != playing.slider) => *at = None,
                None if self.step > 0 => {
                    streams.set(id, Volume::Actual, quieter(&playing.slider, self.step));
                    self.lowered.insert(id, Some(playing.slider));
                }
                _ => {}
            }
        }
    }

    /// 往要的步数变一步。
    fn advance(&mut self, streams: &Streams, wanted: u8) {
        self.look(streams);
        if self.step == 0 {
            for (id, playing) in streams.ours() {
                self.lowered.insert(id, Some(playing.slider));
            }
        }
        self.step = if wanted > self.step {
            self.step + 1
        } else {
            self.step - 1
        };
        for (id, at) in &self.lowered {
            let Some(at) = at else { continue };
            if self.step == 0 {
                streams.set(*id, Volume::Slider, at.clone());
            } else {
                streams.set(*id, Volume::Actual, quieter(at, self.step));
            }
        }
        if self.step == 0 {
            self.lowered.clear();
        }
    }
}

/// 比滑块低这么多步。
fn quieter(slider: &[f32], step: u8) -> Vec<f32> {
    let lower = 10_f64.powf(-DUCK_DB * f64::from(step) / f64::from(STEPS) / 20.0) as f32;
    slider.iter().map(|volume| volume * lower).collect()
}

/// 见本模块说明；管道断了、声音也放回来了才返回。
pub fn duck(pid: u32) -> Result<(), Box<dyn Error + Send + Sync>> {
    let turning = turning()?;
    // 说要走了以后，谁说的都不听了
    let latest = Rc::new(Cell::new(Order::Up));
    let (sender, orders) = channel();
    let _orders = orders.attach(turning.loop_(), {
        let latest = latest.clone();
        move |order| {
            if latest.get() != Order::End {
                latest.set(order);
            }
        }
    });
    // 先于连上 PipeWire：它会另开线程，那些线程要接着挡住这两个信号，不然一来就整个退出，来不及放回来
    let _signals = [Signal::TERM, Signal::INT].map(|signal| {
        let sender = sender.clone();
        let told = move || {
            let _ = sender.send(Order::End);
        };
        turning.loop_().add_signal_local(signal, told)
    });
    let core = connect(&turning)?;
    let ducking = Rc::new(RefCell::new(Ducking::default()));
    let following = streams::follow(&core, pid, {
        let ducking = ducking.clone();
        move |streams| ducking.borrow_mut().look(streams)
    })?;
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let down = line.trim() == "down";
            let _ = sender.send(if down { Order::Down } else { Order::Up });
        }
        let _ = sender.send(Order::End);
    });
    let broken = Rc::new(Cell::new(false));
    let settled = Rc::new(Cell::new(false));
    let _heard = core
        .add_listener_local()
        .done({
            let settled = settled.clone();
            move |_, _| settled.set(true)
        })
        .error({
            let broken = broken.clone();
            move |id, _, result, _| broken.set(broken.get() || disconnected(id, result))
        })
        .register();
    let mut due = Instant::now();
    while !broken.get() {
        let order = latest.get();
        let (wanted, pace) = match order {
            Order::Down => (STEPS, DOWN),
            Order::Up | Order::End => (0, UP),
        };
        let step = ducking.borrow().step;
        let wait = if step != wanted {
            let now = Instant::now();
            if now >= due {
                ducking.borrow_mut().advance(&following.streams, wanted);
                due = now + pace;
            }
            Timeout::Finite(due - now)
        } else if order == Order::End {
            break;
        } else {
            Timeout::Infinite
        };
        turning.loop_().iterate(wait);
    }
    // 等它都收到了再走
    settled.set(false);
    core.sync(0)?;
    while !broken.get() && !settled.get() {
        turning.loop_().iterate(Timeout::Infinite);
    }
    Ok(())
}
