//! 看游戏的感官：看、听、读游戏，把发生的事一件件写到标准输出，每件一行 JSON，见 `senses.rs` 的 `Event`。只在玩着游戏时
//! 开着，关掉就把内存都还了；看懂画面、想说什么都在 Bot 那边。
//!
//! 标准输入每行一个要求：`keep` 把现在的画面留着，`ask` 马上切一段，`ask since` 还要带上刚才留着的那张；`duck` 和 `unduck`
//! 是她开始出声和说完了，压低游戏的声音和放回来。管道断了就结束。
//!
//! 调试陪玩时，打开 App 之前给环境变量 `LILITH_RECORD` 写一个文件夹，看到和听到的就在那里录成录像；平时不录。

mod hearing;
#[cfg(target_os = "linux")]
mod linux;
mod picture;
mod reader;
mod recording;
mod segments;
mod senses;
mod text;

use std::{
    error::Error,
    io::{BufRead, Write},
    path::PathBuf,
    process::ExitCode,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, channel},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use senses::{Event, Order, Senses};

/// 每秒看几帧，检查变化和认字都用它。
pub const FRAMES_PER_SECOND: u32 = 5;

const USAGE: &str = "用法：
  lilith-senses watch <画面在 PipeWire 里的编号> <游戏的进程号>
  lilith-senses replay <录像.mp4> [realtime]
  lilith-senses duck <进程号>";

type Outcome = Result<(), Box<dyn Error + Send + Sync>>;

fn main() -> ExitCode {
    let given: Vec<String> = std::env::args().skip(1).collect();
    let given: Vec<&str> = given.iter().map(String::as_str).collect();
    let done = match given[..] {
        #[cfg(target_os = "linux")]
        ["watch", screen, pid] => watch(screen, pid),
        #[cfg(target_os = "linux")]
        ["duck", pid] => pid.parse().map_err(Into::into).and_then(linux::duck),
        ["replay", video] => replay(video.into(), false),
        ["replay", video, "realtime"] => replay(video.into(), true),
        _ => Err(USAGE.into()),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

fn tell(event: Event) {
    let mut out = std::io::stdout().lock();
    let line = serde_json::to_string(&event).expect("都是写得出来的");
    // 没人听了，标准输入那边会知道
    let _ = writeln!(out, "{line}").and_then(|()| out.flush());
}

/// 认字的模型放在程序旁边。
fn models() -> std::io::Result<PathBuf> {
    Ok(std::env::current_exe()?.with_file_name("models"))
}

/// 听标准输入：要感官做的排着，到下一眼再拿；压低声音的马上做；管道断了就停。
fn listen(
    duck: impl Fn(bool) + Send + 'static,
    stop: impl FnOnce() + Send + 'static,
) -> Receiver<Order> {
    let (sender, asked) = channel();
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let order = match line.trim() {
                "keep" => Order::Keep,
                "ask" => Order::Ask { since: false },
                "ask since" => Order::Ask { since: true },
                "duck" => {
                    duck(true);
                    continue;
                }
                "unduck" => {
                    duck(false);
                    continue;
                }
                other => {
                    eprintln!("看不懂：{other}");
                    continue;
                }
            };
            let _ = sender.send(order);
        }
        stop();
    });
    asked
}

#[cfg(target_os = "linux")]
fn watch(screen: &str, pid: &str) -> Outcome {
    let mut live = linux::Live::open(screen.parse()?, pid.parse()?)?;
    let (ducking, stopping) = (live.remote(), live.remote());
    let asked = listen(move |on| ducking.duck(on), move || stopping.stop());
    let mut recorder = std::env::var_os("LILITH_RECORD")
        .map(|into| {
            let began = SystemTime::now().duration_since(UNIX_EPOCH);
            let name = format!("{}.mp4", began.unwrap_or_default().as_secs());
            recording::Recorder::start(&PathBuf::from(into).join(name))
        })
        .transpose()?;
    let mut senses = Senses::open(&models()?, false, tell);
    while let Some(moment) = live.next()? {
        let orders: Vec<_> = asked.try_iter().collect();
        if let Some(recorder) = &mut recorder {
            recorder.add(&moment, live.ducked())?;
        }
        senses.take(moment, &orders)?;
    }
    senses.finish()
}

fn replay(video: PathBuf, realtime: bool) -> Outcome {
    let stopped = Arc::new(AtomicBool::new(false));
    let stopping = stopped.clone();
    // 录像没有在放声音，压低的不用管
    let asked = realtime.then(|| listen(|_| {}, move || stopping.store(true, Ordering::Relaxed)));
    let mut senses = Senses::open(&models()?, !realtime, tell);
    let began = Instant::now();
    for moment in recording::Replay::open(&video)? {
        if stopped.load(Ordering::Relaxed) {
            break;
        }
        let orders: Vec<_> = asked.iter().flat_map(Receiver::try_iter).collect();
        if realtime {
            thread::sleep(Duration::from_secs_f64(moment.now).saturating_sub(began.elapsed()));
        }
        senses.take(moment, &orders)?;
    }
    senses.finish()
}
