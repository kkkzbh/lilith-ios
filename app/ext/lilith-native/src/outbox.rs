//! 写好了、Bot 还没收下的附件：先抄一份放在 App 自己的目录里，断着网关掉 App、原来的文件挪走或者改了，都能接着送。

use std::{
    collections::HashMap,
    fs,
    io::{self, Read},
    ops::Range,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
};

use nsh_core::{picker::image_size, platform::file_mime_type, prelude::*};
use serde::{Deserialize, de::IgnoredAny};
use tokio::sync::oneshot;

use crate::{
    disk,
    files::{Draft, address, folder, plain, reason, save, settled},
    net::{self, Broken, Reply, Upload},
    sheets::tray,
};

/// 一个文件最大多大，和 Bot 收下的一样。
const MOST_BYTES: u64 = 512 << 20;

/// 比这大的分几次传，一次传这么多：对外的线路一次最多收 100 MB。
const PIECE: u64 = 64 << 20;

/// 和 Bot 收到的接不上时，最多重新问几次。
const ASTRAY: u32 = 3;

/// 正在传的一个；拿掉就停下。
struct Sending {
    stop: oneshot::Sender<()>,
    passed: Arc<AtomicU64>,
}

/// 正在传的，按编号存。
static SENDING: Mutex<Option<HashMap<String, Sending>>> = Mutex::new(None);

/// 抄下来的附件，按编号存。
#[module]
pub struct Outbox;

/// 收好的一份。
#[derive(JsObject)]
pub struct Kept {
    /// 它在本机的地址。
    pub src: String,
    pub size: u32,
    /// 什么类型；看不出来时为空。
    pub mime: String,
    /// 图片存着的尺寸，照相机写的方向没算进去；不是图片、看不出来时为 null。
    pub picture: Option<Picture>,
}

#[derive(JsObject)]
pub struct Picture {
    pub width: i32,
    pub height: i32,
}

/// 传完以后 Bot 的回答，内容还没看过。
#[derive(JsObject)]
pub struct Answer {
    pub status: u32,
    pub body: String,
}

#[module]
impl Outbox {
    /// 存下一份，内容是 `content`。写完整了才算有。
    pub async fn keep(name: String, content: Vec<u8>, mime: String) -> Result<Kept, String> {
        let path = place(&name)?;
        blocking(move || {
            disk::writable()
                .and_then(|()| save(&path, &content))
                .and_then(|()| Kept::of(&path, mime))
                .map_err(|error| format!("存不下来：{}", reason(&error)))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// 把电脑上 `from` 那个文件抄一份存下。`mime` 是系统说的类型，没说时看名字。
    pub async fn copy(name: String, from: String, mime: Option<String>) -> Result<Kept, String> {
        let path = place(&name)?;
        blocking(move || {
            let about = fs::metadata(&from);
            let about = about.map_err(|error| format!("读不了：{}", reason(&error)))?;
            if about.is_dir() {
                return Err("是文件夹".into());
            }
            if about.len() > MOST_BYTES {
                return Err("太大了".into());
            }
            let mime = mime.filter(|mime| !mime.is_empty());
            disk::writable()
                .and_then(|()| copy(Path::new(&from), &path))
                .and_then(|()| Kept::of(&path, mime.unwrap_or(file_mime_type(&from).into())))
                .map_err(|error| format!("存不下来：{}", reason(&error)))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// 收下从照片图库里取好的 `from`，它本来就是 App 自己的，挪过来就行。
    pub async fn adopt(name: String, from: String, mime: String) -> Result<Kept, String> {
        let path = place(&name)?;
        if !Path::new(&from).starts_with(tray()) {
            return Err("这不是从图库里取来的".into());
        }
        blocking(move || {
            let about = fs::metadata(&from);
            if about.is_ok_and(|about| about.len() > MOST_BYTES) {
                let _ = fs::remove_file(&from);
                return Err("太大了".into());
            }
            fs::create_dir_all(disk::outbox())
                .and_then(|()| fs::rename(&from, &path))
                .and_then(|()| Kept::of(&path, mime))
                .map_err(|error| format!("存不下来：{}", reason(&error)))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// 带着密钥 `key` 把存着的 `name` 传给 Bot，`api` 是它的接口从哪里开始，在它那里叫 `called`。内容边读边传，不经过界面；
    /// 大的分几次传，断了下次从断的地方接着。[`Outbox::stop`] 能停下。
    ///
    /// 本机的那一份读不出来时，错误的 `code` 是 `unreadable`。
    pub fn send(
        name: String,
        api: String,
        key: String,
        called: String,
        mime: String,
    ) -> Later<Answer> {
        let to = Address {
            api,
            name: name.clone(),
            key,
            called,
            mime,
        };
        sent(name, async move |passed| to.send(PIECE, passed).await)
    }

    /// 带着密钥 `key` 把 `body`（一段 JSON）发到 `url`，叫 `name`，[`Outbox::stop`] 能停下。iPhone 上看不见 App 以后也送得到。
    pub fn post(name: String, url: String, key: String, body: String) -> Later<Answer> {
        let path = tray().join(format!("{name}.json"));
        let request = HttpRequest::new("POST", url)
            .header("Authorization", format!("Bearer {key}"))
            .header("Content-Type", "application/json");
        sent(name, async move |_| {
            net::post(request, body.into_bytes(), path).await
        })
    }

    /// 正在传的 `name` 交出去了多少字节；没在传、说不上来时是零。
    pub fn passed(name: String) -> f64 {
        let all = sending();
        let one = all.as_ref().and_then(|all| all.get(&name));
        one.map_or(0.0, |one| one.passed.load(Ordering::Relaxed) as f64)
    }

    /// 停下正在传的 `name`；没在传就算了。
    pub fn stop(name: String) {
        if let Some(all) = sending().as_mut() {
            all.remove(&name);
        }
    }

    /// 存着的 `name` 在本机的地址；没有时为 null。
    pub fn kept(name: String) -> Option<String> {
        let path = place(&name).ok()?;
        path.is_file().then(|| address(&path))
    }

    /// 送到了：挪进下载来的那些里面，叫 `cached`，以后看它不用再下载；返回新的地址。
    pub async fn sent(name: String, cached: String) -> Result<String, String> {
        let (from, to) = (place(&name)?, folder().join(plain(&cached)?));
        let moved = address(&to);
        settled(
            blocking(move || {
                fs::create_dir_all(to.parent().expect("a file in the cache"))?;
                // 两处不一定在同一块盘上
                fs::rename(&from, &to).or_else(|_| {
                    copy(&from, &to)?;
                    fs::remove_file(&from)
                })
            })
            .await,
        )?;
        Ok(moved)
    }

    /// 不送了：删掉这几份，没有的就算了。
    pub fn discard(names: Vec<String>) {
        for path in names.iter().filter_map(|name| place(name).ok()) {
            let _ = fs::remove_file(path);
        }
    }

    /// 只留下这几份。上次没来得及删的，打开 App 时清掉。
    pub fn tidy(keep: Vec<String>) {
        for entry in fs::read_dir(disk::outbox()).into_iter().flatten().flatten() {
            if !keep.iter().any(|name| entry.file_name() == name.as_str()) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// 传一个叫 `name` 的，`work` 边传边往它拿到的那个数上加；停下、问传了多少都按名字。
fn sent(
    name: String,
    work: impl AsyncFnOnce(Arc<AtomicU64>) -> Result<Reply, Broken> + 'static,
) -> Later<Answer> {
    // 马上记下：叫了这个就能停，不等它真的开始
    let (stop, stopped) = oneshot::channel();
    let passed = Arc::<AtomicU64>::default();
    {
        let mut all = sending();
        let all = all.get_or_insert_default();
        all.retain(|_, one| !one.stop.is_closed());
        let passed = passed.clone();
        all.insert(name, Sending { stop, passed });
    }
    Later::new(async move {
        let reply = tokio::select! {
            reply = work(passed) => reply,
            _ = stopped => Err(Broken::Net("不传了".into())),
        };
        match reply {
            Ok(reply) => Ok(Answer {
                status: reply.status.into(),
                body: String::from_utf8_lossy(&reply.body).into_owned(),
            }),
            Err(Broken::Disk(error)) => Err(JsError::Error(reason(&error)).with_code("unreadable")),
            Err(Broken::Net(why)) => Err(JsError::Error(why)),
        }
    })
}

/// 传到哪里、怎么说明传的是什么。
struct Address {
    api: String,
    name: String,
    key: String,
    called: String,
    mime: String,
}

/// 分几次传的，Bot 说到哪一步了。
#[derive(Deserialize)]
struct Pieces {
    /// 收到了多少字节。
    #[serde(default)]
    held: u64,
    /// 收齐了才有。
    file: Option<IgnoredAny>,
}

impl Address {
    fn request(&self, method: &str, route: &str) -> HttpRequest {
        HttpRequest::new(method, format!("{}{route}", self.api))
            .header("Authorization", format!("Bearer {}", self.key))
    }

    /// 整份传完，比 `piece` 大的分几次；返回 Bot 最后的回答。
    async fn send(&self, piece: u64, passed: Arc<AtomicU64>) -> Result<Reply, Broken> {
        let path = place(&self.name).map_err(io::Error::other)?;
        self.send_from(&path, piece, passed).await
    }

    async fn send_from(
        &self,
        path: &Path,
        piece: u64,
        passed: Arc<AtomicU64>,
    ) -> Result<Reply, Broken> {
        let size = open(path).await?.metadata()?.len();
        if size <= piece {
            return self.part("/files", path, 0..size, passed).await;
        }
        net::alone().await;
        let route = format!("/pieces/{}", self.name);
        let mut reply = net::ask(self.request("GET", &route)).await?;
        let mut astray = 0;
        loop {
            // 和 Bot 收到的接不上，多半是它没留住：再问一次从哪里接着传
            if misplaced(&reply) && astray < ASTRAY {
                astray += 1;
                reply = net::ask(self.request("GET", &route)).await?;
            }
            // 不是说到哪一步了，就是没做成；收齐了的也交给界面看
            let Some(held) = held(&reply).filter(|held| *held <= size) else {
                return Ok(reply);
            };
            passed.store(held, Ordering::Relaxed);
            let part = held..size.min(held + piece);
            let route = format!("{route}?at={held}&size={size}");
            reply = self.part(&route, path, part, passed.clone()).await?;
        }
    }

    async fn part(
        &self,
        route: &str,
        path: &Path,
        part: Range<u64>,
        passed: Arc<AtomicU64>,
    ) -> Result<Reply, Broken> {
        let request = self
            .request("POST", route)
            .header("Content-Type", self.mime.clone())
            .header("X-File-Name", self.called.clone());
        let from = Upload {
            file: open(path).await?,
            path: path.to_owned(),
            part,
            passed,
        };
        net::send(request, from).await
    }
}

async fn open(path: &Path) -> Result<fs::File, Broken> {
    let path = path.to_owned();
    let file = blocking(move || fs::File::open(path)).await;
    Ok(file.map_err(io::Error::other).flatten()?)
}

/// Bot 说这一段和已经收到的接不上。
fn misplaced(reply: &Reply) -> bool {
    #[derive(Deserialize)]
    struct Refused {
        error: Why,
    }
    #[derive(Deserialize)]
    struct Why {
        code: String,
    }
    let refused = serde_json::from_slice::<Refused>(&reply.body);
    reply.status == 409 && refused.is_ok_and(|refused| refused.error.code == "wrong_place")
}

/// Bot 说还没收齐时，收到了多少字节。
fn held(reply: &Reply) -> Option<u64> {
    let pieces = serde_json::from_slice::<Pieces>(&reply.body).ok()?;
    (reply.ok() && pieces.file.is_none()).then_some(pieces.held)
}

fn place(name: &str) -> Result<PathBuf, String> {
    Ok(disk::outbox().join(plain(name)?))
}

impl Kept {
    /// 图片只读开头，尺寸写在那里。
    fn of(path: &Path, mime: String) -> io::Result<Self> {
        let mut file = fs::File::open(path)?;
        let size = file.metadata()?.len();
        let mut head = Vec::new();
        if mime.starts_with("image/") {
            Read::by_ref(&mut file)
                .take(1 << 20)
                .read_to_end(&mut head)?;
        }
        Ok(Self {
            src: address(path),
            size: size.try_into().unwrap_or(u32::MAX),
            mime,
            picture: image_size(&head).map(|size| Picture {
                width: size.width.0,
                height: size.height.0,
            }),
        })
    }
}

fn sending() -> MutexGuard<'static, Option<HashMap<String, Sending>>> {
    SENDING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 原来的文件只读的话，抄出来的也是，不影响送完以后删掉。
fn copy(from: &Path, to: &Path) -> io::Result<()> {
    let (draft, _) = Draft::new(to)?;
    fs::copy(from, &draft.draft)?;
    draft.done()
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
    };

    use super::*;

    /// 扮演 Bot：每来一个请求记下它要的是什么、带了什么，照次序回答。
    fn bot(answers: Vec<&'static str>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let api = format!("http://{}", listener.local_addr().unwrap());
        let served = std::thread::spawn(move || {
            let one = |answer: &str| {
                let mut from = BufReader::new(listener.accept().unwrap().0);
                let (mut asked, mut size) = (String::new(), 0);
                from.read_line(&mut asked).unwrap();
                loop {
                    let mut line = String::new();
                    from.read_line(&mut line).unwrap();
                    let line = line.trim_end().to_ascii_lowercase();
                    if let Some(length) = line.strip_prefix("content-length: ") {
                        size = length.parse().unwrap();
                    }
                    if line.is_empty() {
                        break;
                    }
                }
                let mut to = from.get_ref();
                if size > 0 {
                    to.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
                }
                let mut body = vec![0; size];
                from.read_exact(&mut body).unwrap();
                let length = answer.len();
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {length}\r\n");
                let mut to = from.get_ref();
                to.write_all(format!("{head}Connection: close\r\n\r\n{answer}").as_bytes())
                    .unwrap();
                let asked = asked.trim_end().trim_end_matches(" HTTP/1.1");
                format!("{asked} {}", String::from_utf8(body).unwrap())
            };
            answers.into_iter().map(one).collect()
        });
        (api, served)
    }

    /// 大的一段一段传，从 Bot 说收到的地方接着；它说收齐了就好了。
    #[test]
    fn a_big_file_goes_on_from_what_the_bot_has() {
        let path = std::env::temp_dir().join(format!("lilith-pieces-{}", std::process::id()));
        fs::write(&path, "0123456789").unwrap();
        let whole = r#"{"file":{"id":"f_1"}}"#;
        let (api, served) = bot(vec![r#"{"held":3}"#, r#"{"held":7}"#, whole]);
        let to = Address {
            api,
            name: "film".into(),
            key: "secret".into(),
            called: "film.mp4".into(),
            mime: "video/mp4".into(),
        };
        let passed = Arc::<AtomicU64>::default();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build();
        let sending = to.send_from(&path, 4, passed.clone());
        let reply = runtime.unwrap().block_on(sending).unwrap();
        assert_eq!(reply.body, whole.as_bytes());
        assert_eq!(passed.load(Ordering::Relaxed), 10);
        assert_eq!(
            served.join().unwrap(),
            [
                "GET /pieces/film ",
                "POST /pieces/film?at=3&size=10 3456",
                "POST /pieces/film?at=7&size=10 789",
            ]
        );
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_copy_that_fails_leaves_nothing_behind() {
        let root = std::env::temp_dir().join(format!("lilith-outbox-{}", std::process::id()));
        let (from, to) = (root.join("plan.pdf"), root.join("outbox/a"));
        assert!(copy(&from, &to).is_err());
        assert_eq!(fs::read_dir(root.join("outbox")).unwrap().count(), 0);
        fs::write(&from, b"plan").unwrap();
        copy(&from, &to).unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"plan");
        assert_eq!(fs::read_dir(root.join("outbox")).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
