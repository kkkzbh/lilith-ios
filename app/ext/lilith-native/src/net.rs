//! 收发大文件：从磁盘边读边传、边收边写，几百 MB 的也只占一小块内存，内容不经过界面那边。用的是引擎里 `fetch` 背后的
//! 那套网络库和同一个连接池；iPhone 上用系统的传输。安卓上两样都没有，测试里扮演的 Bot 也只收得到整份的：这两处整份收发。

#[cfg(target_os = "ios")]
pub mod ios;

use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    ops::Range,
    path::PathBuf,
    sync::{Arc, atomic::AtomicU64},
    time::Duration,
};

use nsh_core::{platform::HttpBody, prelude::*};

/// 整份传时一共最多等多久：没法知道有没有动静，换了网络以后旧连接上的请求等不到回答。
const WHOLE: Duration = Duration::from_secs(300);

/// 要传的一个文件。
pub struct Upload {
    pub file: File,
    /// 它在哪里。
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    pub path: PathBuf,
    /// 这一次传第几个到第几个字节，不含后一个。
    pub part: Range<u64>,
    /// 交出去了多少字节，边传边加；整份传时一直是零。
    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub passed: Arc<AtomicU64>,
}

impl Upload {
    /// 从那一段的开头读到它的结尾。
    pub fn open(mut self) -> io::Result<impl Read + Send + 'static> {
        self.file.seek(SeekFrom::Start(self.part.start))?;
        Ok(self.file.take(self.part.end - self.part.start))
    }
}

/// 对方的回答；`body` 是没写进文件的内容。
#[derive(Debug, Default)]
pub struct Reply {
    pub status: u16,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /// Bot 没答应时说的：错误代码，和给人看的原因。
    pub fn refusal(&self) -> Option<(String, String)> {
        #[derive(serde::Deserialize)]
        struct Refused {
            error: Why,
        }
        #[derive(serde::Deserialize)]
        struct Why {
            code: String,
            message: String,
        }
        let Refused { error } = serde_json::from_slice(&self.body).ok()?;
        Some((error.code, error.message))
    }
}

/// 没有等到回答的原因。
#[derive(Debug)]
pub enum Broken {
    /// 本机的文件读不出、写不下。
    Disk(io::Error),
    Net(String),
}

impl From<io::Error> for Broken {
    fn from(error: io::Error) -> Self {
        Self::Disk(error)
    }
}

/// 发出 `request`，内容是 `from` 的那一段。不等了就丢掉它，请求当场断开。
pub async fn send(request: HttpRequest, from: Upload) -> Result<Reply, Broken> {
    transfer(request, Some(from), None).await
}

/// 发出 `request`，等回答。
pub async fn ask(request: HttpRequest) -> Result<Reply, Broken> {
    transfer(request, None, None).await
}

/// 发出 `request`，内容是 `body`。和界面自己的请求走同一条连接；iPhone 上离开了就写在 `path`，交给系统送。
pub async fn post(
    request: HttpRequest,
    body: Vec<u8>,
    #[cfg_attr(not(target_os = "ios"), allow(unused_variables))] path: PathBuf,
) -> Result<Reply, Broken> {
    let mut quick = request.clone();
    quick.follow_redirects = false;
    quick.body = HttpBody::Bytes(body.clone());
    let quick = async {
        let answer = fetch(quick).await;
        let answer = answer.map_err(|error| Broken::Net(error.to_string()))?;
        Ok(Reply {
            status: answer.status(),
            body: answer.body,
        })
    };
    #[cfg(target_os = "ios")]
    if !crate::disk::pretending() {
        if crate::away::active() {
            tokio::select! {
                reply = quick => return reply,
                () = crate::away::left() => {}
            }
        }
        let (to, size) = (path.clone(), body.len() as u64);
        let kept = blocking(move || {
            to.parent().map_or(Ok(()), std::fs::create_dir_all)?;
            std::fs::write(&to, body)?;
            File::open(to)
        });
        let from = Upload {
            file: settled(kept.await)?,
            path: path.clone(),
            part: 0..size,
            passed: Arc::default(),
        };
        let reply = ios::transfer(request, Some(from), None).await;
        let _ = std::fs::remove_file(path);
        return reply;
    }
    quick.await
}

/// 打开 App 后、开始送以前叫一次：上次打开时交给系统还没送完的不再送。只有 iPhone 上有。
pub async fn alone() {
    #[cfg(target_os = "ios")]
    if !crate::disk::pretending() {
        ios::alone().await;
    }
}

/// 要写成的一个文件。
pub struct Download {
    pub file: File,
    /// 它在哪里。
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    pub path: PathBuf,
    /// 有多大；不知道时为零。
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    pub size: u64,
    /// 写下了多少字节，边收边加；整份收时一直是零。
    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub passed: Arc<AtomicU64>,
}

/// 发出 `request`，做成了就把收到的内容写进 `into`。不等了就丢掉它，请求当场断开。
pub async fn receive(request: HttpRequest, into: Download) -> Result<Reply, Broken> {
    transfer(request, None, Some(into)).await
}

async fn transfer(
    mut request: HttpRequest,
    from: Option<Upload>,
    into: Option<Download>,
) -> Result<Reply, Broken> {
    // 密钥只给 Bot：转到别处就算失败
    request.follow_redirects = false;
    #[cfg(target_os = "ios")]
    if !crate::disk::pretending() {
        return ios::transfer(request, from, into).await;
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    if !crate::disk::pretending() {
        return stream::transfer(request, from, into).await;
    }
    let sending = from.is_some();
    tokio::select! {
        reply = whole(request, from, into.map(|into| into.file)) => reply,
        () = timer(WHOLE), if sending => Err(Broken::Net("太久没有回答".into())),
    }
}

async fn whole(
    mut request: HttpRequest,
    from: Option<Upload>,
    into: Option<File>,
) -> Result<Reply, Broken> {
    if let Some(from) = from {
        let mut content = Vec::new();
        let read = blocking(move || from.open()?.read_to_end(&mut content).map(|_| content)).await;
        request.body = HttpBody::Bytes(settled(read)?);
    }
    let answer = fetch(request)
        .await
        .map_err(|error| Broken::Net(error.to_string()))?;
    let (status, body) = (answer.status(), answer.body);
    let mut reply = Reply { status, body };
    if let Some(mut into) = into.filter(|_| reply.ok()) {
        let body = std::mem::take(&mut reply.body);
        settled(blocking(move || into.write_all(&body)).await)?;
    }
    Ok(reply)
}

fn settled<T, E: ToString>(done: Result<io::Result<T>, E>) -> Result<T, Broken> {
    done.map_err(|error| Broken::Net(error.to_string()))?
        .map_err(Broken::Disk)
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod stream {
    use std::sync::{Mutex, PoisonError, atomic::Ordering};

    use nsh_engine::{FetchEvent, FetchTask, net::network};
    use tokio::sync::oneshot;

    use super::*;

    /// 一次从磁盘读多少。
    const CHUNK: usize = 64 << 10;
    /// 连着这么多次、每次隔这么久去看，都没有动静就是断了：换了网络以后，旧连接要很久才报错。
    const SILENT: u32 = 6;
    const GLANCE: Duration = Duration::from_secs(5);

    /// 正在收发的一个请求，等结果的这边和请求自己的线程共用。
    #[derive(Default)]
    struct Request {
        /// 拿掉它，请求就断开。
        task: Mutex<Option<Box<dyn FetchTask>>>,
        /// 每有一点动静就加一。
        moved: AtomicU64,
    }

    /// 等结果的这边不在了，请求也不用再做。
    struct Watched(Arc<Request>);

    impl Drop for Watched {
        fn drop(&mut self) {
            let task = self
                .0
                .task
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take();
            drop(task);
        }
    }

    pub async fn transfer(
        mut request: HttpRequest,
        from: Option<Upload>,
        into: Option<Download>,
    ) -> Result<Reply, Broken> {
        if let Some(from) = &from {
            let size = from.part.end - from.part.start;
            // 对方先看过有多大、是谁，说可以了再传：不收的不用白传几百 MB
            request = request
                .header("Content-Length", size.to_string())
                .header("Expect", "100-continue");
            request.body = HttpBody::Stream;
        }
        let watched = Watched(Arc::default());
        let (tell, mut told) = oneshot::channel();
        {
            // 占着它直到放好：请求的线程要第一块时就用得上
            let mut task = watched
                .0
                .task
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            let from = match from {
                Some(from) => {
                    let passed = from.passed.clone();
                    Some((from.open().map_err(Broken::Disk)?, passed))
                }
                None => None,
            };
            let events = events(watched.0.clone(), from, into, tell);
            *task = Some(network().fetch(request, events));
        }
        let (mut seen, mut silent) = (0, 0);
        loop {
            tokio::select! {
                done = &mut told => {
                    return done.unwrap_or_else(|_| Err(Broken::Net("请求断开了".into())));
                }
                () = timer(GLANCE) => {
                    let moved = watched.0.moved.load(Ordering::Relaxed);
                    silent = if moved == seen { silent + 1 } else { 0 };
                    if silent == SILENT {
                        return Err(Broken::Net("连接没有动静".into()));
                    }
                    seen = moved;
                }
            }
        }
    }

    /// 请求的每一步，都在它自己的线程上：读下一块、写下收到的，有了结果就告诉等着的那边。
    fn events(
        request: Arc<Request>,
        mut from: Option<(impl Read + Send + 'static, Arc<AtomicU64>)>,
        mut into: Option<Download>,
        tell: Tell,
    ) -> Box<dyn FnMut(FetchEvent) + Send> {
        let mut tell = Some(tell);
        let mut reply = Reply::default();
        Box::new(move |event| {
            request.moved.fetch_add(1, Ordering::Relaxed);
            let step = match event {
                FetchEvent::BodyWanted => feed(&request, from.as_mut()),
                FetchEvent::Head(head) => {
                    reply.status = head.status;
                    return;
                }
                FetchEvent::Data(data) => match into.as_mut().filter(|_| reply.ok()) {
                    Some(into) => {
                        into.passed.fetch_add(data.len() as u64, Ordering::Relaxed);
                        into.file.write_all(&data)
                    }
                    None => return reply.body.extend(data),
                },
                FetchEvent::End => return finish(&mut tell, Ok(std::mem::take(&mut reply))),
                FetchEvent::Failed(why) => return finish(&mut tell, Err(Broken::Net(why))),
            };
            if let Err(error) = step {
                finish(&mut tell, Err(Broken::Disk(error)));
            }
        })
    }

    type Tell = oneshot::Sender<Result<Reply, Broken>>;

    /// 结果只说一次。
    fn finish(tell: &mut Option<Tell>, done: Result<Reply, Broken>) {
        if let Some(tell) = tell.take() {
            let _ = tell.send(done);
        }
    }

    /// 交出文件的下一块；读完了就说完了。
    fn feed(request: &Request, from: Option<&mut (impl Read, Arc<AtomicU64>)>) -> io::Result<()> {
        let mut chunk = vec![0; CHUNK];
        let mut read = 0;
        if let Some((from, passed)) = from {
            read = from.read(&mut chunk)?;
            passed.fetch_add(read as u64, Ordering::Relaxed);
        }
        chunk.truncate(read);
        let mut task = request.task.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(task) = task.as_mut() {
            if read == 0 {
                task.finish();
            } else {
                task.send(chunk);
            }
        }
        Ok(())
    }
}

#[cfg(all(test, not(any(target_os = "ios", target_os = "android"))))]
mod tests {
    use std::{
        io::{BufRead, BufReader, Seek},
        net::{TcpListener, TcpStream},
        path::PathBuf,
        sync::{atomic::Ordering, mpsc},
    };

    use super::*;

    /// 扮演 Bot：收到一个请求的头以后交给 `answer`，返回它的地址。
    fn serve(answer: impl FnOnce(BufReader<TcpStream>, Vec<String>) + Send + 'static) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/files", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let mut from = BufReader::new(listener.accept().unwrap().0);
            let mut head = Vec::new();
            loop {
                let mut line = String::new();
                from.read_line(&mut line).unwrap();
                match line.trim_end() {
                    "" => break,
                    line => head.push(line.to_ascii_lowercase()),
                }
            }
            answer(from, head);
        });
        address
    }

    fn say(to: &TcpStream, text: &str) {
        let mut to = to;
        to.write_all(text.as_bytes()).unwrap();
    }

    fn wait<T>(work: impl Future<Output = T>) -> T {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build();
        runtime.unwrap().block_on(work)
    }

    /// 一个 `size` 大的文件，全是零，不真占那么大地方。
    fn file(name: &str, size: u64) -> (PathBuf, Upload) {
        let path = std::env::temp_dir().join(format!("lilith-net-{}-{name}", std::process::id()));
        File::create(&path).unwrap().set_len(size).unwrap();
        let upload = Upload {
            file: File::open(&path).unwrap(),
            path: path.clone(),
            part: 0..size,
            passed: Arc::default(),
        };
        (path, upload)
    }

    /// 边读边传：对方先知道有多大，它收得慢时这边也不往前多读。
    #[test]
    fn a_big_file_is_read_only_as_fast_as_it_is_sent() {
        let size = 300 << 20;
        let (path, from) = file("big", size);
        // 两个共用一个读到哪里的位置
        let mut same = from.file.try_clone().unwrap();
        let passed = from.passed.clone();
        let (tell, told) = mpsc::channel();
        let url = serve(move |mut from, head| {
            say(from.get_ref(), "HTTP/1.1 100 Continue\r\n\r\n");
            let mut got = io::copy(&mut from.by_ref().take(1024), &mut io::sink()).unwrap();
            std::thread::sleep(Duration::from_millis(300));
            let read = same.stream_position().unwrap();
            // 传了多少，界面上看得到
            assert_eq!(passed.load(Ordering::Relaxed), read);
            got += io::copy(&mut from.by_ref().take(size - got), &mut io::sink()).unwrap();
            tell.send((head, read, got)).unwrap();
            say(
                from.get_ref(),
                "HTTP/1.1 201 Created\r\ncontent-length: 2\r\n\r\n{}",
            );
        });
        let reply = wait(stream::transfer(
            HttpRequest::new("POST", url),
            Some(from),
            None,
        ));
        let reply = reply.unwrap();
        assert_eq!((reply.status, reply.body.as_slice()), (201, &b"{}"[..]));
        let (head, read, got) = told.recv().unwrap();
        assert!(
            head.contains(&format!("content-length: {size}")),
            "{head:?}"
        );
        assert!(
            !head
                .iter()
                .any(|line| line.starts_with("transfer-encoding"))
        );
        assert!(read < 32 << 20, "{read}");
        assert_eq!(got, size);
        std::fs::remove_file(path).unwrap();
    }

    /// 对方看了头就不收：不用传完才知道，说的话也读得到。
    #[test]
    fn a_refusal_comes_before_the_content() {
        let (path, from) = file("refused", 300 << 20);
        let url = serve(|from, head| {
            assert!(
                head.contains(&"expect: 100-continue".to_owned()),
                "{head:?}"
            );
            say(
                from.get_ref(),
                "HTTP/1.1 413 Too Large\r\ncontent-length: 3\r\nconnection: close\r\n\r\nbig",
            );
        });
        let reply = wait(stream::transfer(
            HttpRequest::new("POST", url),
            Some(from),
            None,
        ));
        let reply = reply.unwrap();
        assert_eq!((reply.status, reply.body.as_slice()), (413, &b"big"[..]));
        std::fs::remove_file(path).unwrap();
    }

    /// 不等了，那一头马上看到连接断开，不会接着传完。
    #[test]
    fn dropping_it_closes_the_connection() {
        let (path, from) = file("stopped", 300 << 20);
        let (started, starts) = tokio::sync::oneshot::channel();
        let (tell, told) = mpsc::channel();
        let url = serve(move |mut from, _| {
            say(from.get_ref(), "HTTP/1.1 100 Continue\r\n\r\n");
            let mut some = [0; 1024];
            from.read_exact(&mut some).unwrap();
            started.send(()).unwrap();
            // 收到一点就等着，看对方会不会断
            std::thread::sleep(Duration::from_millis(200));
            let rest = io::copy(&mut from, &mut io::sink()).unwrap_or_default();
            tell.send(rest).unwrap();
        });
        wait(async {
            tokio::select! {
                reply = stream::transfer(HttpRequest::new("POST", url), Some(from), None) => {
                    panic!("{reply:?}")
                }
                _ = starts => {}
            }
        });
        let rest = told.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(rest < 100 << 20, "{rest}");
        std::fs::remove_file(path).unwrap();
    }

    /// 收到一半断了不算收完。
    #[test]
    fn a_broken_download_fails() {
        for (sent, whole) in [("0123456789", true), ("01234", false)] {
            let url = serve(move |from, _| {
                say(
                    from.get_ref(),
                    &format!("HTTP/1.1 200 OK\r\ncontent-length: 10\r\n\r\n{sent}"),
                );
            });
            let (path, _) = file(&format!("got-{whole}"), 0);
            let passed = Arc::<AtomicU64>::default();
            let into = Download {
                file: File::create(&path).unwrap(),
                path: path.clone(),
                size: 0,
                passed: passed.clone(),
            };
            let reply = wait(stream::transfer(HttpRequest::get(url), None, Some(into)));
            assert_eq!(reply.is_ok(), whole, "{reply:?}");
            assert_eq!(passed.load(Ordering::Relaxed), sent.len() as u64);
            if whole {
                assert_eq!(std::fs::read(&path).unwrap(), sent.as_bytes());
            }
            std::fs::remove_file(path).unwrap();
        }
    }
}
