//! 见上一层：iPhone 上用系统的传输。内容从文件到网络、从网络到文件，都不进内存；大文件交给系统的传输服务，离开 App 以后也
//! 接着传，传完了系统叫醒 App。

use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    ptr::NonNull,
    sync::{
        Arc, Mutex, MutexGuard, OnceLock, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use block2::{DynBlock, RcBlock};
use nsh_core::prelude::*;
use nsh_platform_ios::SessionCompletion;
use objc2::{
    AnyThread, DefinedClass, define_class, msg_send,
    rc::Retained,
    runtime::{NSObject, NSObjectProtocol, ProtocolObject},
};
use objc2_foundation::{
    NSArray, NSData, NSError, NSHTTPURLResponse, NSMutableURLRequest, NSString, NSURL,
    NSURLRequest, NSURLSession, NSURLSessionConfiguration, NSURLSessionDataDelegate,
    NSURLSessionDataTask, NSURLSessionDelegate, NSURLSessionDownloadDelegate,
    NSURLSessionDownloadTask, NSURLSessionTask, NSURLSessionTaskDelegate,
};
use tokio::sync::oneshot::{self, Sender};

use super::{Broken, Download, Reply, Upload};
use crate::{away, sheets::tray};

/// 系统的传输服务里，这个 App 的那一份叫什么。
pub const BACKGROUND: &str = "lilith.files";
/// 比这大的交给系统的传输服务；小的自己传更快开始，传到一半离开了再交给系统：没有信号时它等有了再传，App 停下了也不耽误。
const LARGE: u64 = 4 << 20;
/// 这么久一点动静都没有就是断了；一个文件最多传这么久（秒）。
const SILENCE_S: f64 = 60.0;
const LONGEST_S: f64 = 6.0 * 3600.0;
/// 系统叫醒 App 说传完了，再留这么久，好接着传下一段、送出带着它的那条消息。App 被关掉过的话，这时要重新打开。
const NEXT: Duration = Duration::from_secs(10);

/// 正在收发的一个。
struct Job {
    into: Option<Download>,
    reply: Reply,
    /// 本机的文件没写下。
    broken: Option<std::io::Error>,
    passed: Arc<AtomicU64>,
    /// 见 [`Sent::before`]。
    before: u64,
    tell: Sender<Result<Reply, Broken>>,
}

/// 系统只肯传整个文件：要传的是其中一段时，先抄出来，传完删掉。
struct Sent {
    path: PathBuf,
    size: u64,
    passed: Arc<AtomicU64>,
    /// 前面几段已经传过的；换一份连接重传这一段时，也从这里数起。
    before: u64,
    copied: bool,
}

impl Sent {
    async fn of(from: Upload) -> Result<Self, Broken> {
        let (size, passed) = (from.part.end - from.part.start, from.passed.clone());
        let before = passed.load(Ordering::Relaxed);
        let copied = size != from.file.metadata()?.len();
        let mut path = from.path.clone();
        if copied {
            let name = path.file_name().unwrap_or_default().to_owned();
            path = tray().join(format!("{}.piece", name.display()));
            let to = path.clone();
            let copy = blocking(move || {
                fs::create_dir_all(tray())?;
                io::copy(&mut from.open()?, &mut File::create(to)?)
            });
            copy.await.map_err(io::Error::other).flatten()?;
        }
        Ok(Self {
            path,
            size,
            passed,
            before,
            copied,
        })
    }
}

impl Drop for Sent {
    fn drop(&mut self) {
        if self.copied {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// 一份连接，和它正在收发的。
struct Line {
    session: Retained<NSURLSession>,
    jobs: Arc<Mutex<HashMap<usize, Job>>>,
}

/// 等结果的这边不在了，请求也不用再做。
struct Watched(Retained<NSURLSessionTask>);

impl Drop for Watched {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}

pub async fn transfer(
    request: HttpRequest,
    from: Option<Upload>,
    into: Option<Download>,
) -> Result<Reply, Broken> {
    let from = match from {
        Some(from) => Some(Sent::of(from).await?),
        None => None,
    };
    let size = from.as_ref().map(|from| from.size);
    let size = size.or(into.as_ref().map(|into| into.size));
    let large = size.is_some_and(|size| size > LARGE);
    let system = large || (from.is_some() && !away::active());
    let (answer, watched) = begin(&request, from.as_ref(), into, system)?;
    let answer = if system || from.is_none() {
        answer.await
    } else {
        tokio::select! {
            done = answer => done,
            () = away::left() => {
                drop(watched);
                let (answer, _watched) = begin(&request, from.as_ref(), None, true)?;
                answer.await
            }
        }
    };
    answer.unwrap_or_else(|_| Err(Broken::Net("请求断开了".into())))
}

type Answer = oneshot::Receiver<Result<Reply, Broken>>;

/// 开始收发；`system` 是交给系统的传输服务。
fn begin(
    request: &HttpRequest,
    from: Option<&Sent>,
    into: Option<Download>,
    system: bool,
) -> Result<(Answer, Watched), Broken> {
    let url = NSURL::URLWithString(&NSString::from_str(&request.url));
    let url = url.ok_or_else(|| Broken::Net("地址不对".into()))?;
    let asked = NSMutableURLRequest::requestWithURL(&url);
    asked.setHTTPMethod(&NSString::from_str(&request.method));
    for (name, value) in &request.headers {
        asked.setValue_forHTTPHeaderField(
            Some(&NSString::from_str(value)),
            &NSString::from_str(name),
        );
    }
    let line = if system { background() } else { here() };
    let task: Retained<NSURLSessionTask> = match from {
        Some(from) => {
            let file = NSURL::fileURLWithPath(&NSString::from_str(&from.path.to_string_lossy()));
            let task = line.session.uploadTaskWithRequest_fromFile(&asked, &file);
            Retained::into_super(Retained::into_super(task))
        }
        // 系统的传输服务只肯收成文件，收好了再挪过来
        None if system => Retained::into_super(line.session.downloadTaskWithRequest(&asked)),
        None => Retained::into_super(line.session.dataTaskWithRequest(&asked)),
    };
    let (tell, answer) = oneshot::channel();
    let passed = from.map(|from| from.passed.clone());
    let passed = passed.or(into.as_ref().map(|into| into.passed.clone()));
    let passed = passed.unwrap_or_default();
    let job = Job {
        into,
        reply: Reply::default(),
        broken: None,
        before: from.map_or(0, |from| from.before),
        passed,
        tell,
    };
    lock(&line.jobs).insert(task.taskIdentifier(), job);
    task.resume();
    Ok((answer, Watched(task)))
}

/// App 自己的一份。
fn here() -> &'static Line {
    static LINE: OnceLock<Line> = OnceLock::new();
    LINE.get_or_init(|| {
        let setup = NSURLSessionConfiguration::ephemeralSessionConfiguration();
        setup.setTimeoutIntervalForRequest(SILENCE_S);
        Line::new(&setup)
    })
}

/// 系统的传输服务里的一份。
fn background() -> &'static Line {
    static LINE: OnceLock<Line> = OnceLock::new();
    LINE.get_or_init(|| {
        let setup = NSURLSessionConfiguration::backgroundSessionConfigurationWithIdentifier(
            &NSString::from_str(BACKGROUND),
        );
        setup.setDiscretionary(false);
        setup.setTimeoutIntervalForRequest(SILENCE_S);
        setup.setTimeoutIntervalForResource(LONGEST_S);
        Line::new(&setup)
    })
}

/// 以前打开 App 时交给系统、已经没人等结果的，停下。留着的话系统还会替它们重试，和现在传的抢，不发了的也会送出去。
pub async fn alone() {
    let (tell, asked) = oneshot::channel();
    {
        let line = background();
        let jobs = line.jobs.clone();
        let once = Mutex::new(Some(tell));
        let sort = RcBlock::new(move |tasks: NonNull<NSArray<NSURLSessionTask>>| {
            // SAFETY: 系统给的一串，一直有。
            for task in unsafe { tasks.as_ref() } {
                if !lock(&jobs).contains_key(&task.taskIdentifier()) {
                    task.cancel();
                }
            }
            if let Some(tell) = lock(&once).take() {
                let _ = tell.send(());
            }
        });
        // SAFETY: 块在系统的线程上叫一次，里面的东西都能换线程用。
        unsafe { line.session.getAllTasksWithCompletionHandler(&sort) };
    }
    let _ = asked.await;
}

/// 传完了的那几个是系统叫醒 App 说的；说完了要告诉它，丢掉就是告诉了。
static WOKEN: Mutex<Vec<SessionCompletion>> = Mutex::new(Vec::new());

/// 系统为传输的事叫醒了 App。
pub fn woken(completion: &SessionCompletion) {
    lock(&WOKEN).push(completion.clone());
    background();
}

impl Line {
    fn new(setup: &NSURLSessionConfiguration) -> Self {
        let jobs = Arc::<Mutex<HashMap<usize, Job>>>::default();
        let carrier = Carrier::alloc().set_ivars(jobs.clone());
        // SAFETY: `NSObject` 的初始化；不给队列，系统自己开一条；这份连接一直留着，回话的人由它留着。
        let session = unsafe {
            let carrier: Retained<Carrier> = msg_send![super(carrier), init];
            NSURLSession::sessionWithConfiguration_delegate_delegateQueue(
                setup,
                Some(ProtocolObject::from_ref(&*carrier)),
                None,
            )
        };
        Self { session, jobs }
    }
}

define_class!(
    /// 听系统说收发到哪一步了，都在这份连接自己的队列上。
    // SAFETY: 父类没有要求；没有析构。
    #[unsafe(super(NSObject))]
    #[ivars = Arc<Mutex<HashMap<usize, Job>>>]
    struct Carrier;

    unsafe impl NSObjectProtocol for Carrier {}

    unsafe impl NSURLSessionDelegate for Carrier {
        #[unsafe(method(URLSessionDidFinishEventsForBackgroundURLSession:))]
        fn finished(&self, _session: &NSURLSession) {
            let woken = std::mem::take(&mut *lock(&WOKEN));
            if !woken.is_empty() {
                std::thread::spawn(move || {
                    std::thread::sleep(NEXT);
                    drop(woken);
                });
            }
        }
    }

    unsafe impl NSURLSessionTaskDelegate for Carrier {
        #[unsafe(method(URLSession:task:didSendBodyData:totalBytesSent:totalBytesExpectedToSend:))]
        fn sent(
            &self,
            _session: &NSURLSession,
            task: &NSURLSessionTask,
            _bytes: i64,
            sent: i64,
            _whole: i64,
        ) {
            if let Some(job) = lock(self.ivars()).get(&task.taskIdentifier()) {
                let passed = job.before + sent.max(0) as u64;
                job.passed.store(passed, Ordering::Relaxed);
            }
        }

        // 密钥只给 Bot：转到别处就算失败
        #[unsafe(method(URLSession:task:willPerformHTTPRedirection:newRequest:completionHandler:))]
        unsafe fn redirected(
            &self,
            _session: &NSURLSession,
            _task: &NSURLSessionTask,
            _response: &NSHTTPURLResponse,
            _request: &NSURLRequest,
            go_on: &DynBlock<dyn Fn(*mut NSURLRequest)>,
        ) {
            go_on.call((std::ptr::null_mut(),));
        }

        #[unsafe(method(URLSession:task:didCompleteWithError:))]
        fn completed(
            &self,
            _session: &NSURLSession,
            task: &NSURLSessionTask,
            error: Option<&NSError>,
        ) {
            let Some(job) = lock(self.ivars()).remove(&task.taskIdentifier()) else {
                // App 被系统关掉过，等它的那边已经不在了
                return;
            };
            let Job { mut reply, broken, tell, .. } = job;
            reply.status = status(task);
            let done = match (broken, error) {
                (Some(broken), _) => Err(Broken::Disk(broken)),
                (None, Some(error)) => {
                    Err(Broken::Net(error.localizedDescription().to_string()))
                }
                (None, None) => Ok(reply),
            };
            let _ = tell.send(done);
        }
    }

    unsafe impl NSURLSessionDownloadDelegate for Carrier {
        #[unsafe(method(URLSession:downloadTask:didFinishDownloadingToURL:))]
        fn downloaded(&self, _session: &NSURLSession, task: &NSURLSessionDownloadTask, at: &NSURL) {
            self.keep(task, at);
        }

        #[unsafe(method(URLSession:downloadTask:didWriteData:totalBytesWritten:totalBytesExpectedToWrite:))]
        fn written(
            &self,
            _session: &NSURLSession,
            task: &NSURLSessionDownloadTask,
            _bytes: i64,
            written: i64,
            _whole: i64,
        ) {
            if let Some(job) = lock(self.ivars()).get(&task.taskIdentifier()) {
                job.passed.store(written.max(0) as u64, Ordering::Relaxed);
            }
        }
    }

    unsafe impl NSURLSessionDataDelegate for Carrier {
        #[unsafe(method(URLSession:dataTask:didReceiveData:))]
        fn received(&self, _session: &NSURLSession, task: &NSURLSessionDataTask, data: &NSData) {
            let mut jobs = lock(self.ivars());
            let Some(job) = jobs.get_mut(&task.taskIdentifier()) else {
                return;
            };
            let good = (200..300).contains(&status(task));
            match job.into.as_mut().filter(|_| good) {
                Some(into) => {
                    job.passed.fetch_add(data.len() as u64, Ordering::Relaxed);
                    if let Err(error) = into.file.write_all(&data.to_vec()) {
                        job.broken = Some(error);
                        task.cancel();
                    }
                }
                None => job.reply.body.extend(data.to_vec()),
            }
        }
    }
);

impl Carrier {
    /// 收成的文件系统马上要删，挪到要放的地方。
    fn keep(&self, task: &NSURLSessionTask, from: &NSURL) {
        let mut jobs = lock(self.ivars());
        let Some(job) = jobs.get_mut(&task.taskIdentifier()) else {
            return;
        };
        let Some(from) = from.path().map(|path| path.to_string()) else {
            return;
        };
        let from = Path::new(&from);
        let done = match &job.into {
            Some(into) if (200..300).contains(&status(task)) => {
                fs::rename(from, &into.path).or_else(|_| fs::copy(from, &into.path).map(drop))
            }
            _ => fs::read(from).map(|body| job.reply.body = body),
        };
        job.broken = done.err();
    }
}

fn status(task: &NSURLSessionTask) -> u16 {
    let response = task.response();
    let answer = response
        .as_ref()
        .and_then(|response| response.downcast_ref::<NSHTTPURLResponse>());
    answer.map_or(0, |answer| answer.statusCode() as u16)
}
