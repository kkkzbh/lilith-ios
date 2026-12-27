//! 写好了、Bot 还没收下的附件：先抄一份放在 App 自己的目录里，断着网关掉 App、原来的文件挪走或者改了，都能接着送。

use std::{
    collections::HashMap,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
};

use nsh_core::{picker::image_size, platform::file_mime_type, prelude::*};
use tokio::sync::oneshot;

use crate::{
    disk,
    files::{Draft, address, folder, plain, reason, save, settled},
    net::{self, Broken, Upload},
};

/// 一个文件最大多大，和 Bot 收下的一样。
const MOST_BYTES: u64 = 512 << 20;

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

    /// 带着密钥 `key` 把存着的 `name` 传到 `url`，在 Bot 那里叫 `called`。内容边读边传，不经过界面。[`Outbox::stop`] 能停下。
    ///
    /// 本机的那一份读不出来时，错误的 `code` 是 `unreadable`。
    pub fn send(
        name: String,
        url: String,
        key: String,
        called: String,
        mime: String,
    ) -> Later<Answer> {
        // 马上记下：叫了这个就能停，不等它真的开始
        let (stop, stopped) = oneshot::channel();
        let passed = Arc::<AtomicU64>::default();
        {
            let mut all = sending();
            let all = all.get_or_insert_default();
            all.retain(|_, one| !one.stop.is_closed());
            let passed = passed.clone();
            all.insert(name.clone(), Sending { stop, passed });
        }
        Later::new(async move {
            let request = HttpRequest::new("POST", url)
                .header("Authorization", format!("Bearer {key}"))
                .header("Content-Type", mime)
                .header("X-File-Name", called);
            let sent = async {
                let path = place(&name).map_err(io::Error::other)?;
                let from = blocking(move || fs::File::open(path));
                let file = from.await.map_err(io::Error::other).flatten()?;
                net::send(request, Upload { file, passed }).await
            };
            let reply = tokio::select! {
                reply = sent => reply,
                _ = stopped => Err(Broken::Net("不传了".into())),
            };
            match reply {
                Ok(reply) => Ok(Answer {
                    status: reply.status.into(),
                    body: String::from_utf8_lossy(&reply.body).into_owned(),
                }),
                Err(Broken::Disk(error)) => {
                    Err(JsError::Error(reason(&error)).with_code("unreadable"))
                }
                Err(Broken::Net(why)) => Err(JsError::Error(why)),
            }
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
    use super::*;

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
