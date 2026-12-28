//! 看游戏的小程序：玩着游戏时才开着，看、听、读屏幕上的字都在它里面，见 `ext/lilith-senses`。这里只管开关，和它一行行地说话。

use std::{
    io::{BufRead, BufReader, Write},
    process::{ChildStdin, Command, Stdio},
    sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError},
    thread,
};

use nsh_core::{JsonValue, fake::Fake, prelude::*};
use tokio::sync::{
    Mutex as Turn,
    mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel},
};

/// 它装在 App 的程序旁边的哪里，见 `nsh.json` 的 `linux.assets` 和 `scripts/build-senses.sh`。
const PROGRAM: &str = "nsh/assets/senses/lilith-senses";

/// 看游戏的小程序，同一时刻只有一个。
#[module]
pub struct Senses;

#[module]
impl Senses {
    /// 开始看，`screen` 和 `pid` 见 `Desk.game`；原来在看的就不看了。返回这是第几次看。
    pub fn watch(screen: u32, pid: u32) -> Result<u32, String> {
        let (sender, events) = unbounded_channel();
        let mut telling = telling();
        telling.program = match telling.program.take() {
            Some(Program::Pretended { asked, .. }) => Some(Program::Pretended { sender, asked }),
            _ => Some(Program::Running(start(screen, pid, sender)?)),
        };
        telling.events = Arc::new(Turn::new(events));
        telling.count += 1;
        Ok(telling.count)
    }

    /// 等第 `watch` 次看的下一件事，是它写的一行；看完了，或者又开始了一次时为 null，没能好好看完时说明为什么。
    pub async fn next(watch: u32) -> Result<Option<String>, String> {
        let events = {
            let telling = telling();
            if telling.count != watch {
                return Ok(None);
            }
            telling.events.clone()
        };
        let next = events.lock().await.recv().await;
        next.transpose()
    }

    /// 提一个要求，写法见它的说明；没在看时什么也不做。
    pub fn ask(order: String) {
        match &mut telling().program {
            // 刚好退出了的，`next` 会说
            Some(Program::Running(input)) => drop(writeln!(input, "{order}")),
            Some(Program::Pretended { asked, .. }) => asked.push(order),
            None => {}
        }
    }

    /// 不看了：它交出剩下的一段，把游戏的声音放回来再退出。
    pub fn stop() {
        let mut telling = telling();
        match &mut telling.program {
            Some(Program::Pretended { sender, .. }) => *sender = unbounded_channel().0,
            program => *program = None,
        }
    }
}

type Event = Result<String, String>;

/// 说话的那一头。
enum Program {
    /// 关上管道它就结束；App 不管怎么退出，管道都会断。
    Running(ChildStdin),
    Pretended {
        sender: UnboundedSender<Event>,
        asked: Vec<String>,
    },
}

struct Telling {
    /// 第几次看。
    count: u32,
    program: Option<Program>,
    events: Arc<Turn<UnboundedReceiver<Event>>>,
}

static TELLING: LazyLock<Mutex<Telling>> = LazyLock::new(|| {
    Mutex::new(Telling {
        count: 0,
        program: None,
        events: Arc::new(Turn::new(unbounded_channel().1)),
    })
});

fn telling() -> MutexGuard<'static, Telling> {
    TELLING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 开起来，它写的每一行都交给 `tell`；没能好好结束时，最后交的是为什么。
fn start(screen: u32, pid: u32, tell: UnboundedSender<Event>) -> Result<ChildStdin, String> {
    let app = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut child = Command::new(app.with_file_name(PROGRAM))
        .args(["watch", &screen.to_string(), &pid.to_string()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("看游戏的程序没有打开：{error}"))?;
    let (Some(input), Some(output), Some(errors)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err("和看游戏的程序说不上话".into());
    };
    let complaint = thread::spawn(move || {
        let lines = BufReader::new(errors).lines().map_while(Result::ok);
        lines.inspect(|line| log::warn!("看游戏：{line}")).last()
    });
    thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            let _ = tell.send(Ok(line));
        }
        let complaint = complaint.join().ok().flatten();
        let ended = child.wait();
        if !ended.as_ref().is_ok_and(|status| status.success()) {
            log::warn!("看游戏的程序停了：{ended:?}");
            let why = complaint.unwrap_or_else(|| "看游戏的程序自己停了".into());
            let _ = tell.send(Err(why));
        }
    });
    Ok(input)
}

/// 测试里扮演它：`tell [事]` 说一件事，`end []` 看完了，`fail [为什么]` 没能看完，`asked []` 问提过哪些要求。
pub struct Pretend;

impl Fake for Pretend {
    fn install(&self) {
        let (sender, events) = unbounded_channel();
        let mut telling = telling();
        telling.program = Some(Program::Pretended {
            sender,
            asked: Vec::new(),
        });
        telling.events = Arc::new(Turn::new(events));
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        let mut telling = telling();
        let Some(Program::Pretended { sender, asked }) = &mut telling.program else {
            return Err("没有在扮演".into());
        };
        match method {
            "tell" => {
                let event = args.first().ok_or("少了参数")?;
                let _ = sender.send(Ok(event.to_string()));
            }
            "end" => *sender = unbounded_channel().0,
            "fail" => {
                let why = args.first().and_then(JsonValue::as_str);
                let _ = sender.send(Err(why.ok_or("少了参数")?.into()));
            }
            "asked" => return Ok(asked.iter().cloned().collect()),
            _ => return Err("只有 tell、end、fail 和 asked".into()),
        }
        Ok(JsonValue::Null)
    }
}
