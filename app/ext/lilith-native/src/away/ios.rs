//! 见上一层：iPhone 上怎么请系统帮忙。

#[path = "island.rs"]
mod island;

use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    ptr::NonNull,
    sync::{
        Mutex, MutexGuard, Once, OnceLock, PoisonError,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use block2::RcBlock;
use dispatch2::{DispatchQueue, DispatchQueueAttr, DispatchRetained, DispatchTime};
use nsh_platform_apple::notifications::{
    ForeignNotification, ForeignNotificationHandler, Presentation, set_foreign_handler,
};
use nsh_platform_ios::{ApplicationEvent, SessionCompletion};
use objc2::{
    AnyThread, MainThreadMarker, define_class, msg_send,
    rc::Retained,
    runtime::{NSObject, NSObjectProtocol, ProtocolObject},
};
use objc2_background_tasks::{BGAppRefreshTaskRequest, BGTask, BGTaskScheduler};
use objc2_foundation::{
    NSArray, NSData, NSDate, NSError, NSHTTPURLResponse, NSMutableCopying, NSMutableURLRequest,
    NSNotification, NSNotificationCenter, NSNotificationName, NSNumber, NSString, NSURL,
    NSURLErrorCancelled, NSURLRequest, NSURLResponse, NSURLSession, NSURLSessionConfiguration,
    NSURLSessionDelegate, NSURLSessionDownloadDelegate, NSURLSessionDownloadTask, NSURLSessionTask,
    NSURLSessionTaskDelegate,
};
use objc2_ui_kit::{
    UIApplication, UIApplicationDidBecomeActiveNotification,
    UIApplicationDidEnterBackgroundNotification, UIApplicationWillResignActiveNotification,
    UIBackgroundTaskInvalid,
};
use objc2_user_notifications::{
    UNMutableNotificationContent, UNNotification, UNNotificationInterruptionLevel,
    UNNotificationRequest, UNNotificationSound, UNNotificationTrigger,
    UNTimeIntervalNotificationTrigger, UNUserNotificationCenter,
};
use serde::Deserialize;
use tokio::sync::Notify;

use self::island::{Look, Pose};
use super::{AtWork, Kept, Known, News, OVER, PRESSED, Ring};
use crate::{net, pass::pass, vault};

/// 系统替 App 等着的几个请求，第几个就等到第几句。每个单独一份：一份里的都答了，系统才叫醒 App。
const WATCHES: [&str; 3] = ["lilith.news.1", "lilith.news.2", "lilith.news.3"];
/// 系统叫醒 App 去问一次，用的名字和 `nsh.json` 里写的一样。
const REFRESH: &str = "cn.kkkzbh.lilith.refresh";
/// 通知的编号从这里开头，后面是第几条，或者哪个提醒的哪一次。
const NEWS: &str = "news-";
const RING: &str = "ring-";

/// 没有事在做时，离开后再留这么久：马上切回来就不用重新连。
const LINGER: Duration = Duration::from_secs(10);
/// 说了要停手以后，再给界面这么久把对话存好。
const WIND_UP: Duration = Duration::from_secs(1);
/// 没有安排时，隔这么久再请系统叫醒；安排了事的，过了那个时间这么久再叫，那时才有结果。
const SELDOM: Duration = Duration::from_secs(30 * 60);
const SETTLED: Duration = Duration::from_secs(60);
/// Bot 每分钟给一个空行，这么久没有就是断了，系统会重新去问；它自己最多等一个小时。
const SILENCE_S: f64 = 150.0;
const LONGEST_S: f64 = 3_900.0;
/// 没等到像样的回答（Bot 正在重启、线路断了）时，隔这么久再去等（秒），一次比一次久；都试过了就算了。
const AGAIN_S: [f64; 9] = [15.0, 30.0, 60.0, 120.0, 240.0, 480.0, 600.0, 600.0, 600.0];
/// 问一次最多等这么久。
const LOOK_S: f64 = 20.0;
/// 她在灵动岛上说的最后的话，之后在锁屏上留多久（秒）。
const SAID_S: f64 = 900.0;

/// App 正看得见、在用。
static LEFT: Notify = Notify::const_new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
/// 正留着的工夫，没有时是系统说的那个无效的编号。
static HOLD: AtomicUsize = AtomicUsize::new(0);
/// 和系统传输服务的连接，按名字存。
static SESSIONS: Mutex<Option<HashMap<String, Retained<NSURLSession>>>> = Mutex::new(None);
/// 系统叫醒 App 收结果，收完了要告诉它；丢掉就是告诉了。
static WOKEN: Mutex<Vec<(String, SessionCompletion)>> = Mutex::new(Vec::new());
static KEPT: Mutex<Option<Kept>> = Mutex::new(None);
/// 她正在做什么；没在做事时没有。
static DOING: Mutex<Option<AtWork>> = Mutex::new(None);

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}

/// App 启动完之前叫一次，在主线程上。
pub fn install() {
    static ONCE: Once = Once::new();
    if MainThreadMarker::new().is_none() {
        return;
    }
    ONCE.call_once(|| {
        set_foreign_handler(Pressed);
        nsh_platform_ios::on_application_event(|event| {
            let ApplicationEvent::BackgroundUrlSession {
                identifier,
                completion,
                ..
            } = event
            else {
                return;
            };
            if WATCHES.contains(identifier) {
                lock(&WOKEN).push(((*identifier).into(), (*completion).clone()));
                session(identifier);
            } else if *identifier == net::ios::BACKGROUND {
                net::ios::woken(completion);
            }
        });
        // SAFETY: 都是系统的通知名；启动完之前登记，每个名字只登记一次。
        unsafe {
            follow(UIApplicationWillResignActiveNotification, resigned);
            follow(UIApplicationDidEnterBackgroundNotification, hidden);
            follow(UIApplicationDidBecomeActiveNotification, shown);
            let look = RcBlock::new(|task: NonNull<BGTask>| refresh(task));
            let known = BGTaskScheduler::sharedScheduler()
                .registerForTaskWithIdentifier_usingQueue_launchHandler(
                    &NSString::from_str(REFRESH),
                    None,
                    &look,
                );
            if !known {
                log::warn!("安装包里没写 {REFRESH}，系统不会叫醒 App");
            }
        }
    });
}

fn follow(name: &'static NSNotificationName, then: fn(MainThreadMarker)) {
    let heard = RcBlock::new(move |_: NonNull<NSNotification>| {
        // 这几个通知都在主线程上发
        if let Some(mtm) = MainThreadMarker::new() {
            then(mtm);
        }
    });
    // SAFETY: 不挑是谁发的；块只用到主线程上的东西，也只在主线程上被叫。
    let watching = unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(name),
            None,
            None,
            &heard,
        )
    };
    // 跟着整个 App 走
    std::mem::forget(watching);
}

/// App 正看得见、在用。
pub fn active() -> bool {
    ACTIVE.load(Ordering::Relaxed)
}

/// 等到离开。
pub async fn left() {
    LEFT.notified().await;
}

/// 点了这里发的通知。App 开着时来的不弹出来：对话里就有。
struct Pressed;

impl ForeignNotificationHandler for Pressed {
    fn presentation(&self, _notification: &ForeignNotification) -> Presentation {
        Presentation::default()
            .banner(false)
            .list(false)
            .sound(false)
            .badge(false)
    }

    fn pressed(&self, _notification: &ForeignNotification) {
        PRESSED.tell(PRESSED.now() + 1);
    }
}

// ---- 看得见、看不见 ----

/// 快要看不见了。这时交出去的请求还算 App 在用时开始的，系统不会往后拖。
fn resigned(_mtm: MainThreadMarker) {
    ACTIVE.store(false, Ordering::Relaxed);
    LEFT.notify_waiters();
    let busy = with(|kept| kept.known.busy || !kept.known.sending.is_empty());
    if busy {
        watch();
        if let Some(doing) = &*lock(&DOING) {
            show(doing);
        }
    }
}

fn hidden(mtm: MainThreadMarker) {
    with(|kept| save(kept));
    again(None);
    let ended = RcBlock::new(wind_up);
    let name = NSString::from_str("finish");
    let hold = UIApplication::sharedApplication(mtm)
        .beginBackgroundTaskWithName_expirationHandler(Some(&name), Some(&ended));
    // SAFETY: 系统一直在的常量。
    if hold == unsafe { UIBackgroundTaskInvalid } {
        OVER.tell(true);
        return;
    }
    HOLD.store(hold, Ordering::Relaxed);
    if with(|kept| !kept.known.busy && kept.known.sending.is_empty()) {
        later(LINGER, move || {
            if HOLD.load(Ordering::Relaxed) == hold {
                wind_up();
            }
        });
    }
}

/// 系统要收回工夫了，或者没有事要做了。
fn wind_up() {
    let hold = HOLD.load(Ordering::Relaxed);
    OVER.tell(true);
    later(WIND_UP, move || release(hold));
}

/// 还给系统；已经换了一次的不管。
fn release(hold: usize) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    // SAFETY: 系统一直在的常量。
    let none = unsafe { UIBackgroundTaskInvalid };
    let same = HOLD.compare_exchange(hold, none, Ordering::Relaxed, Ordering::Relaxed);
    if same.is_ok() && hold != none {
        UIApplication::sharedApplication(mtm).endBackgroundTask(hold);
    }
}

fn shown(_mtm: MainThreadMarker) {
    ACTIVE.store(true, Ordering::Relaxed);
    OVER.tell(false);
    release(HOLD.load(Ordering::Relaxed));
    unwatch();
    island::leave();
    with(|kept| kept.unseen = 0);
    clear();
    badge(0);
}

fn later(wait: Duration, then: impl FnOnce() + Send + 'static) {
    let when = DispatchTime::try_from(wait).unwrap_or(DispatchTime::NOW);
    let _ = DispatchQueue::main().after(when, then);
}

// ---- 记着的 ----

/// 要在系统叫进来的线程上读写，那时界面可能还没有，所以自己从系统给 App 的目录算起。
fn path() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    Some(home.join("Library/Application Support/lilith/away.json"))
}

/// 看一眼、改一改记着的；第一次从盘上读。
fn with<R>(change: impl FnOnce(&mut Kept) -> R) -> R {
    let mut kept = lock(&KEPT);
    change(kept.get_or_insert_with(|| {
        let text = path().and_then(|path| fs::read(path).ok());
        text.and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default()
    }))
}

fn save(kept: &Kept) {
    let Some(path) = path() else {
        return log::warn!("不知道 App 的目录在哪，离开以后要记着的没存");
    };
    let text = serde_json::to_vec(kept).unwrap_or_default();
    let written = (path.parent())
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::write(path, text));
    if let Err(error) = written {
        log::warn!("离开以后要记着的没存下来：{error}");
    }
}

pub fn know(known: Known) {
    with(|kept| kept.know(known));
}

pub fn remind() {
    look(|_| {});
}

/// 离开以后头一阵 App 还在走，她做到哪一步了，灵动岛上跟着换。做完了不在这里说：Bot 的回答里才有她说的话。
pub fn doing(doing: Option<AtWork>) {
    DispatchQueue::main().exec_async(move || {
        let mut now = lock(&DOING);
        if let Some(doing) = doing.as_ref().filter(|_| !ACTIVE.load(Ordering::Relaxed)) {
            show(doing);
        }
        *now = doing;
    });
}

pub fn stranded(name: String, ids: Vec<String>) {
    DispatchQueue::main().exec_async(move || {
        if active() {
            return;
        }
        let (waiting, unseen) = with(|kept| {
            kept.known.sending.retain(|id| !ids.contains(id));
            save(kept);
            let waiting = kept.known.busy || !kept.known.sending.is_empty();
            (waiting, kept.unseen)
        });
        // 交出去的几个还在等这几条送到
        let before = now_ms() as u64 - 1;
        line().exec_async(move || cancel(before));
        if waiting {
            watch();
        } else {
            island::leave();
        }
        let text = match ids.len() {
            1 => "有一条还没送到，打开 App 看看".into(),
            many => format!("有 {many} 条还没送到，打开 App 看看"),
        };
        tell(&name, "stranded", &text, unseen, false);
    });
}

fn show(doing: &AtWork) {
    island::show(&Look {
        name: &doing.name,
        pose: if doing.thinking {
            Pose::Thinking
        } else {
            Pose::Working
        },
        line: &doing.line,
        since: Some(doing.since),
        lasts: LONGEST_S,
    });
}

pub fn forget() {
    unwatch();
    DispatchQueue::main().exec_async(island::leave);
    with(|kept| {
        *kept = Kept::default();
        save(kept);
    });
    ring(Vec::new());
    clear();
    badge(0);
}

// ---- 问 Bot ----

/// 钥匙串里连着的 Bot，和界面存的是同一份；去哪里问另外记着，见 [`Known::base`]。
#[derive(Deserialize)]
struct Account {
    key: String,
}

/// 给请求带上现在的通行证；密钥本身不发出去，地址也许没有加密。没连着 Bot 时为 `None`。
fn sign(request: &NSMutableURLRequest) -> Option<()> {
    let account = vault::read("account").ok()??;
    let Account { key } = serde_json::from_str(&account).ok()?;
    let pass = pass(&key, now_ms() as u64);
    request.setValue_forHTTPHeaderField(
        Some(&NSString::from_str(&format!("Bearer {pass}"))),
        &NSString::from_str("Authorization"),
    );
    Some(())
}

/// 问有什么要提醒的，`wait` 是等到第几句才回答，0 是马上。没连着 Bot 时为 `None`。
fn asking(wait: usize) -> Option<Retained<NSMutableURLRequest>> {
    let (base, origin, after, sent) = with(|kept| {
        let Known {
            base,
            origin,
            sending,
            ..
        } = &kept.known;
        let origin = origin.clone().unwrap_or_default();
        (base.clone(), origin, kept.after(), sending.join(","))
    });
    if base.is_empty() {
        return None;
    }
    let url =
        format!("{base}/api/app/v1/news?origin={origin}&after={after}&sent={sent}&wait={wait}");
    let url = NSURL::URLWithString(&NSString::from_str(&url))?;
    let request = NSMutableURLRequest::requestWithURL(&url);
    sign(&request)?;
    Some(request)
}

fn status(response: Option<&NSURLResponse>) -> Option<isize> {
    Some(response?.downcast_ref::<NSHTTPURLResponse>()?.statusCode())
}

/// 回答在最后一行，前面的空行是在等。
fn read(body: &[u8], response: Option<&NSURLResponse>) -> Option<News> {
    let status = status(response)?;
    if status != 200 {
        log::warn!("问有没有新的话，Bot 回答 {status}");
        return None;
    }
    let line = body
        .rsplit(|byte| *byte == b'\n')
        .find(|line| !line.is_empty())?;
    serde_json::from_slice(line)
        .inspect_err(|error| log::warn!("Bot 的回答读不懂：{error}"))
        .ok()
}

/// 马上问一次，收下以后叫 `then`，说问到了没有。返回能停下它的。
fn look(then: impl Fn(bool) + 'static) -> Option<Retained<NSURLSessionTask>> {
    let Some(request) = asking(0) else {
        then(false);
        return None;
    };
    request.setTimeoutInterval(LOOK_S);
    let setup = NSURLSessionConfiguration::ephemeralSessionConfiguration();
    let answered = RcBlock::new(
        move |body: *mut NSData, response: *mut NSURLResponse, _: *mut NSError| {
            // SAFETY: 系统给的，没有时是空的。
            let (body, response) = unsafe { (body.as_ref(), response.as_ref()) };
            let news = body.and_then(|body| read(&body.to_vec(), response));
            let got = news.is_some();
            if let Some(news) = news {
                hear(&news);
            }
            then(got);
        },
    );
    // SAFETY: 块在系统的线程上叫一次，里面的东西都能换线程用。
    let task = unsafe {
        NSURLSession::sessionWithConfiguration(&setup)
            .dataTaskWithRequest_completionHandler(&request, &answered)
    };
    task.resume();
    Some(Retained::into_super(task))
}

/// 收下 Bot 的回答：提醒该提醒的，换上新的闹钟，再请系统过一阵叫醒。
fn hear(news: &News) {
    let active = ACTIVE.load(Ordering::Relaxed);
    let (fresh, unseen, rings) = with(|kept| {
        let fresh = if active { Vec::new() } else { kept.take(news) };
        let rings = kept.ring(&news.reminders, now_ms());
        save(kept);
        (fresh, kept.unseen, rings)
    });
    ring(rings);
    if active {
        return;
    }
    // 她在灵动岛上就在那里说，通知不再另外响一声
    let last = fresh.last().map(|notice| notice.text.clone());
    let (name, next) = (news.name.clone(), news.next);
    let busy = news.going();
    DispatchQueue::main().exec_async(move || {
        let there = speak(&name, last.as_deref(), busy);
        for notice in &fresh {
            tell(&name, &notice.seq.to_string(), &notice.text, unseen, there);
        }
        again(next);
    });
}

/// 灵动岛上跟着换；她在那里说了最后的话时返回 true。
fn speak(name: &str, last: Option<&str>, busy: bool) -> bool {
    if busy {
        island::keep(LONGEST_S);
        return false;
    }
    let Some(line) = last else {
        island::rest();
        return false;
    };
    island::finish(&Look {
        name,
        pose: Pose::Done,
        line,
        since: None,
        lasts: SAID_S,
    })
}

// ---- 系统的传输服务替 App 等 ----

/// 和传输服务打交道要跨进程，不占着主线程；都在这一条队列上，按先后来。
fn line() -> &'static DispatchQueue {
    static LINE: OnceLock<DispatchRetained<DispatchQueue>> = OnceLock::new();
    LINE.get_or_init(|| DispatchQueue::new("lilith.away", DispatchQueueAttr::SERIAL))
}

fn watch() {
    // 用离开的时间当编号：App 被系统关掉、重新打开过，也比以前交出去的大
    let round = now_ms() as u64;
    line().exec_async(move || {
        for index in 0..WATCHES.len() {
            if let Some(request) = asking(index + 1) {
                wait(&request, index, round, 0);
            }
        }
    });
}

/// 请系统等第 `index` 个；`tries` 是前面几次没等到像样的回答，要隔一会儿再去。
fn wait(request: &NSURLRequest, index: usize, round: u64, tries: usize) {
    let task = session(WATCHES[index]).downloadTaskWithRequest(request);
    if let Some(pause) = tries.checked_sub(1).and_then(|before| AGAIN_S.get(before)) {
        task.setEarliestBeginDate(Some(&NSDate::dateWithTimeIntervalSinceNow(*pause)));
    }
    task.setTaskDescription(Some(&NSString::from_str(&format!("{round}/{tries}"))));
    task.resume();
}

/// 这个请求是哪次离开时交出去的，前面几次没等到。
fn mark(task: &NSURLSessionTask) -> Option<(u64, usize)> {
    let text = task.taskDescription()?.to_string();
    let (round, tries) = text.split_once('/')?;
    Some((round.parse().ok()?, tries.parse().ok()?))
}

/// 问过的一个请求，换一个线程再问。
struct Asked(Retained<NSURLRequest>);

// SAFETY: 系统记着的是抄下来的一份，不会再变。
unsafe impl Send for Asked {}

impl Asked {
    /// 问的还是一样的，通行证换成现在的：等了这么久，原来的也许过期了。
    fn again(&self) -> Option<Retained<NSMutableURLRequest>> {
        let request = self.0.mutableCopy();
        sign(&request)?;
        Some(request)
    }
}

/// 没等到像样的回答，还不知道她做得怎么样了：再等，除非对方回来了。
fn lost(session: &NSURLSession, task: &NSURLSessionTask) {
    let name = session.configuration().identifier();
    let index = name.and_then(|name| {
        let name = name.to_string();
        WATCHES.iter().position(|watch| *watch == name)
    });
    let (Some(index), Some((round, tries))) = (index, mark(task)) else {
        return;
    };
    if active() || tries >= AGAIN_S.len() {
        return;
    }
    // 问的要一样：等到第几句是从那时的 `after` 数起的，换成现在的就要多等几句
    let Some(request) = task.originalRequest() else {
        return;
    };
    let asked = Asked(request);
    line().exec_async(move || {
        if let Some(request) = asked.again() {
            wait(&request, index, round, tries + 1);
        }
    });
}

/// 看得见了，自己连着，不用再等。App 被系统关掉过的话，这次启动之前交出去的也还在等。
fn unwatch() {
    let until = now_ms() as u64;
    line().exec_async(move || cancel(until));
}

/// 停下到 `until` 为止交出去的；这中间又离开了一次的话，那一次的留着。
fn cancel(until: u64) {
    for name in WATCHES {
        let cancel = RcBlock::new(move |tasks: NonNull<NSArray<NSURLSessionTask>>| {
            // SAFETY: 系统给的一串，一直有。
            for task in unsafe { tasks.as_ref() } {
                if mark(&task).is_none_or(|(round, _)| round <= until) {
                    task.cancel();
                }
            }
        });
        // SAFETY: 块里只有一个数。
        unsafe { session(name).getAllTasksWithCompletionHandler(&cancel) };
    }
}

fn session(name: &str) -> Retained<NSURLSession> {
    let mut all = lock(&SESSIONS);
    let all = all.get_or_insert_default();
    if let Some(session) = all.get(name) {
        return session.clone();
    }
    let setup = NSURLSessionConfiguration::backgroundSessionConfigurationWithIdentifier(
        &NSString::from_str(name),
    );
    setup.setDiscretionary(false);
    setup.setTimeoutIntervalForRequest(SILENCE_S);
    setup.setTimeoutIntervalForResource(LONGEST_S);
    // SAFETY: `NSObject` 的初始化。
    let hearer: Retained<Hearer> = unsafe { msg_send![Hearer::alloc(), init] };
    // SAFETY: 不给队列，系统自己开一条；这份连接一直留着，回话的人由它留着。
    let session = unsafe {
        NSURLSession::sessionWithConfiguration_delegate_delegateQueue(
            &setup,
            Some(ProtocolObject::from_ref(&*hearer)),
            None,
        )
    };
    all.insert(name.into(), session.clone());
    session
}

define_class!(
    /// 听系统的传输服务说等到了什么。
    // SAFETY: 父类没有要求；没有自己的字段，也没有析构。
    #[unsafe(super(NSObject))]
    struct Hearer;

    unsafe impl NSObjectProtocol for Hearer {}

    unsafe impl NSURLSessionDelegate for Hearer {
        #[unsafe(method(URLSessionDidFinishEventsForBackgroundURLSession:))]
        fn finished(&self, session: &NSURLSession) {
            let name = session.configuration().identifier();
            let name = name.map(|name| name.to_string()).unwrap_or_default();
            lock(&WOKEN).retain(|(woken, _)| *woken != name);
        }
    }

    unsafe impl NSURLSessionTaskDelegate for Hearer {
        #[unsafe(method(URLSession:task:didCompleteWithError:))]
        fn completed(
            &self,
            session: &NSURLSession,
            task: &NSURLSessionTask,
            error: Option<&NSError>,
        ) {
            if error.is_some_and(|error| error.code() != NSURLErrorCancelled) {
                lost(session, task);
            }
        }
    }

    unsafe impl NSURLSessionDownloadDelegate for Hearer {
        #[unsafe(method(URLSession:downloadTask:didFinishDownloadingToURL:))]
        fn answered(
            &self,
            session: &NSURLSession,
            task: &NSURLSessionDownloadTask,
            location: &NSURL,
        ) {
            // 这个方法一返回，文件就没有了
            let body = location
                .path()
                .and_then(|path| fs::read(path.to_string()).ok());
            let response = task.response();
            let Some(news) = body.and_then(|body| read(&body, response.as_deref())) else {
                // 不让连了的，再问也一样
                if status(response.as_deref()) != Some(401) {
                    lost(session, task);
                }
                return;
            };
            hear(&news);
            let name = session.configuration().identifier();
            let last = name.is_some_and(|name| name.to_string() == WATCHES[WATCHES.len() - 1]);
            // 几个都等到了，事还没做完，接着等；系统可能会拖一拖
            if last && news.going() && !ACTIVE.load(Ordering::Relaxed) {
                watch();
            }
        }
    }
);

// ---- 系统偶尔叫醒 App ----

/// 请系统过一阵叫醒 App；`next` 是 Bot 说的下一次可能有事的时间（毫秒）。
fn again(next: Option<f64>) {
    let soon = next.map(|next| (next - now_ms()) / 1000.0 + SETTLED.as_secs_f64());
    let wait = soon
        .filter(|soon| *soon > 0.0)
        .map_or(SELDOM.as_secs_f64(), |soon| soon.min(SELDOM.as_secs_f64()));
    // SAFETY: 名字登记过；没答应时有错误。
    let asked = unsafe {
        let request = BGAppRefreshTaskRequest::initWithIdentifier(
            BGAppRefreshTaskRequest::alloc(),
            &NSString::from_str(REFRESH),
        );
        request.setEarliestBeginDate(Some(&NSDate::dateWithTimeIntervalSinceNow(wait)));
        BGTaskScheduler::sharedScheduler().submitTaskRequest_error(&request)
    };
    if let Err(error) = asked {
        log::info!("系统不肯叫醒 App：{}", error.localizedDescription());
    }
}

fn refresh(task: NonNull<BGTask>) {
    again(None);
    // SAFETY: 系统给的，一直到说做完了都有效；这里多留一份。
    let Some(task) = (unsafe { Retained::retain(task.as_ptr()) }) else {
        return;
    };
    let done = task.clone();
    // SAFETY: 哪个线程上都能说做完了。
    let looking = look(move |got| unsafe { done.setTaskCompletedWithSuccess(got) });
    if let Some(looking) = looking {
        let stop = RcBlock::new(move || looking.cancel());
        // SAFETY: 系统自己抄一份块。
        unsafe { task.setExpirationHandler(Some(&stop)) };
    }
}

// ---- 通知 ----

/// 发一条通知，`id` 一样的换掉原来的；`quiet` 是只放进通知中心，不响也不弹出来。
fn tell(name: &str, id: &str, text: &str, unseen: u32, quiet: bool) {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(name));
    content.setBody(&NSString::from_str(text));
    content.setThreadIdentifier(&NSString::from_str("chat"));
    if quiet {
        content.setInterruptionLevel(UNNotificationInterruptionLevel::Passive);
    } else {
        content.setSound(Some(&UNNotificationSound::defaultSound()));
    }
    content.setBadge(Some(&NSNumber::new_u32(unseen)));
    add(&format!("{NEWS}{id}"), &content, None);
}

/// 换成这些闹钟，已经在里面、名字也一样的不动。
fn ring(rings: Vec<Ring>) {
    let center = UNUserNotificationCenter::currentNotificationCenter();
    let sort = RcBlock::new(move |pending: NonNull<NSArray<UNNotificationRequest>>| {
        // SAFETY: 系统给的一串，一直有。
        let pending = unsafe { pending.as_ref() }.iter();
        let pending: Vec<_> = pending
            .map(|request| (request.identifier(), request.content().title().to_string()))
            .filter(|(id, _)| id.to_string().starts_with(RING))
            .collect();
        let name = |ring: &Ring| format!("{RING}{}-{}", ring.due.id, ring.due.at);
        let wanted: Vec<_> = rings.iter().map(name).collect();
        let gone: Vec<_> = (pending.iter())
            .filter(|(id, _)| !wanted.contains(&id.to_string()))
            .map(|(id, _)| id.clone())
            .collect();
        if !gone.is_empty() {
            UNUserNotificationCenter::currentNotificationCenter()
                .removePendingNotificationRequestsWithIdentifiers(&NSArray::from_retained_slice(
                    &gone,
                ));
        }
        for (ring, id) in rings.iter().zip(&wanted) {
            let wait = (ring.due.at - now_ms()) / 1000.0;
            // 换了名字的重新交一次，编号一样，系统会换掉原来的
            let same = |(one, title): &(Retained<NSString>, String)| {
                one.to_string() == *id && *title == ring.title
            };
            if wait <= 0.0 || pending.iter().any(same) {
                continue;
            }
            let content = UNMutableNotificationContent::new();
            content.setTitle(&NSString::from_str(&ring.title));
            content.setBody(&NSString::from_str("到时间了"));
            content.setThreadIdentifier(&NSString::from_str("reminders"));
            content.setSound(Some(&UNNotificationSound::defaultSound()));
            let when =
                UNTimeIntervalNotificationTrigger::triggerWithTimeInterval_repeats(wait, false);
            add(id, &content, Some(&when));
        }
    });
    center.getPendingNotificationRequestsWithCompletionHandler(&sort);
}

fn add(id: &str, content: &UNMutableNotificationContent, when: Option<&UNNotificationTrigger>) {
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
        &NSString::from_str(id),
        content,
        when,
    );
    let added = RcBlock::new(|error: *mut NSError| {
        // SAFETY: 没成时系统给一个有效的错误，别的时候是空的。
        if let Some(error) = unsafe { error.as_ref() } {
            log::warn!("通知没发成：{}", error.localizedDescription());
        }
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .addNotificationRequest_withCompletionHandler(&request, Some(&added));
}

/// 收走已经弹出来的。
fn clear() {
    let sort = RcBlock::new(|shown: NonNull<NSArray<UNNotification>>| {
        // SAFETY: 系统给的一串，一直有。
        let shown = unsafe { shown.as_ref() }.iter();
        let ours: Vec<_> = shown
            .map(|one| one.request().identifier())
            .filter(|id| {
                let id = id.to_string();
                id.starts_with(NEWS) || id.starts_with(RING)
            })
            .collect();
        if !ours.is_empty() {
            UNUserNotificationCenter::currentNotificationCenter()
                .removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&ours));
        }
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .getDeliveredNotificationsWithCompletionHandler(&sort);
}

fn badge(count: usize) {
    UNUserNotificationCenter::currentNotificationCenter()
        .setBadgeCount_withCompletionHandler(count as isize, None);
}

fn now_ms() -> f64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.unwrap_or_default().as_secs_f64() * 1000.0
}
