//! 带着密钥下载图片、语音和她的素材，放进缓存目录。内容不会变，下载过的直接用；内容不经过 TSX，翻对话时不卡。

use std::{
    fmt, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
};

use nsh_core::{platform::clipboard::data_uri, prelude::*};
use serde::Deserialize;

use crate::{
    album, disk,
    net::{self, Broken, Download},
};

/// 随包带上的她，见 App 的 `pack-skin.mjs`。
const PACKED: &str = "asset:/@lilith-native/skin/";

/// 从 Bot 下载的文件。
#[module]
pub struct Files;

#[module]
impl Files {
    /// 已经下载过的 `name` 在本机的地址；没有时为 null。
    pub fn cached(name: String) -> Option<String> {
        let path = place(&name).ok()?;
        path.is_file().then(|| address(&path))
    }

    /// 带着密钥 `key` 下载 `url`，存成 `name`，返回在本机的地址。`size` 是它有多大，不知道时不给。
    pub async fn download(
        url: String,
        key: String,
        name: String,
        size: Option<f64>,
    ) -> Result<String, JsError> {
        let path = place(&name).map_err(JsError::Error)?;
        if path.is_file() {
            return Ok(address(&path));
        }
        let kept = address(&path);
        let request = HttpRequest::get(url).header("Authorization", format!("Bearer {key}"));
        let draft = settled(blocking(move || Draft::new(&path)).await);
        let (draft, file) = draft.map_err(JsError::Error)?;
        let receiving = Receiving::begin(name);
        let into = Download {
            file,
            path: draft.draft.clone(),
            size: size.unwrap_or_default() as u64,
            passed: receiving.passed.clone(),
        };
        let reply = net::receive(request, into).await.map_err(|broken| {
            JsError::Error(match broken {
                Broken::Disk(error) => reason(&error),
                Broken::Net(why) => {
                    log::warn!("下载断了：{why}");
                    let begun = receiving.passed.load(Ordering::Relaxed) > 0;
                    let said = if begun {
                        "下到一半断了"
                    } else {
                        "现在连不上 Lilith"
                    };
                    said.to_owned()
                }
            })
        })?;
        if !reply.ok() {
            return Err(match reply.refusal() {
                Some((code, message)) => JsError::Error(message).with_code(&code),
                None => JsError::Error(format!("下载失败（{}）", reply.status)),
            });
        }
        draft
            .done()
            .map_err(|error| JsError::Error(reason(&error)))?;
        Ok(kept)
    }

    /// 正在下载的 `name` 收到了多少字节；没在下、说不上来时是零。
    pub fn passed(name: String) -> f64 {
        let all = receiving();
        let one = all.iter().find(|(one, _)| *one == name);
        one.map_or(0.0, |(_, passed)| passed.load(Ordering::Relaxed) as f64)
    }

    /// 把随包带上的她放进缓存，像下载过一样；返回还没连上 Bot 时用的头像。没带的包里返回 null。
    pub async fn unpack() -> Result<Option<String>, String> {
        #[derive(Deserialize)]
        struct Packed {
            still: String,
            files: Vec<String>,
        }
        let Ok(index) = fetch(format!("{PACKED}index.json")).await else {
            return Ok(None);
        };
        let packed: Packed =
            serde_json::from_slice(&index.body).map_err(|error| error.to_string())?;
        ours().clone_from(&packed.files);
        for name in &packed.files {
            let path = place(name)?;
            if !path.is_file() {
                let body = fetch(format!("{PACKED}{name}")).await?.body;
                settled(blocking(move || save(&path, &body)).await)?;
            }
        }
        Ok(Some(address(&place(&packed.still)?)))
    }

    /// 给下载好的一个文件起它本来的名字，好交给别的程序；返回它的路径。
    pub async fn named(src: String, name: String) -> Result<String, String> {
        let path = local(&src)?;
        let name = last(&name)?;
        let shelf = folder()
            .join("named")
            .join(path.file_name().unwrap_or_default());
        let copy = shelf.join(name);
        fs::create_dir_all(&shelf).map_err(|error| error.to_string())?;
        if !copy.is_file() {
            let to = copy.clone();
            settled(blocking(move || name_again(&path, &to)).await)?;
        }
        Ok(copy.to_string_lossy().into_owned())
    }

    /// 把下载好的一个文件存一份到 `to`，是对方在系统的保存窗口里挑的；有同名的就换掉，换不换系统已经问过。
    pub async fn save(src: String, to: String) -> Result<(), String> {
        let path = local(&src)?;
        settled(blocking(move || fs::copy(path, to)).await)?;
        Ok(())
    }

    /// 把下载好的一张图片、一段视频（`video`）存进系统的相册。没有相册、对方不让时说明原因。
    pub async fn album(src: String, video: bool) -> Result<(), String> {
        album::keep(local(&src)?, video).await
    }

    /// 把下载好的一个文件存进电脑的“下载”文件夹，有同名的就像浏览器那样在后面写上 (1)；返回存成了哪个文件。
    pub async fn take(src: String, name: String) -> Result<String, String> {
        let path = local(&src)?;
        let name = last(&name)?.to_owned();
        let downloads = disk::downloads().ok_or("这台电脑上没有“下载”文件夹")?;
        let taken = settled(blocking(move || take(&path, &downloads, &name)).await)?;
        Ok(taken.to_string_lossy().into_owned())
    }

    /// 读出下载好的一个文本文件，`src` 是它在本机的地址。
    pub async fn read(src: String) -> Result<String, String> {
        let path = local(&src)?;
        settled(blocking(move || fs::read_to_string(path)).await)
    }

    /// 读出下载好的一张图片，写成能放进剪贴板的 `data:` 地址。
    pub async fn picture(src: String) -> Result<String, String> {
        let path = local(&src)?;
        let content = settled(blocking(move || fs::read(path)).await)?;
        Ok(data_uri("", &content))
    }

    /// 删掉所有下载过的，随包带上的她留着。
    pub fn clear() -> Result<(), String> {
        empty(&folder(), &ours()).map_err(|error| error.to_string())
    }
}

/// 随包带上的那些文件的名字，放进缓存以后才有。
static OURS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn ours() -> MutexGuard<'static, Vec<String>> {
    OURS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 清空 `folder`，只留下名字在 `kept` 里的文件。
fn empty(folder: &Path, kept: &[String]) -> io::Result<()> {
    let all = match fs::read_dir(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        all => all?,
    };
    for one in all {
        let one = one?;
        if one.file_type()?.is_dir() {
            fs::remove_dir_all(one.path())?;
        } else if !kept.iter().any(|name| one.file_name() == name.as_str()) {
            fs::remove_file(one.path())?;
        }
    }
    Ok(())
}

/// 正在下载的各收到了多少字节。
static RECEIVING: Mutex<Vec<(String, Arc<AtomicU64>)>> = Mutex::new(Vec::new());

fn receiving() -> MutexGuard<'static, Vec<(String, Arc<AtomicU64>)>> {
    RECEIVING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 正在下载的一个，下完、不下了就从 [`RECEIVING`] 里拿掉。
struct Receiving {
    passed: Arc<AtomicU64>,
}

impl Receiving {
    fn begin(name: String) -> Self {
        let passed = Arc::<AtomicU64>::default();
        receiving().push((name, passed.clone()));
        Self { passed }
    }
}

impl Drop for Receiving {
    fn drop(&mut self) {
        receiving().retain(|(_, passed)| !Arc::ptr_eq(passed, &self.passed));
    }
}

/// 在后台读写文件的结果，没成的写明原因。
pub(crate) fn settled<T>(done: Result<io::Result<T>, impl fmt::Display>) -> Result<T, String> {
    done.map_err(|error| error.to_string())?
        .map_err(|error| reason(&error))
}

/// 读写文件为什么没成，写给人看。
pub(crate) fn reason(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::StorageFull => "磁盘满了".into(),
        io::ErrorKind::PermissionDenied => "没有权限".into(),
        io::ErrorKind::NotFound => "文件已经不在了".into(),
        _ => error.to_string(),
    }
}

/// 只能在界面叫进来的时候要：系统叫进来的线程上不知道 App 的目录在哪，先在这边要好再带过去。
pub(crate) fn folder() -> PathBuf {
    let folder = nsh_core::cache_dir().unwrap_or_else(|| disk::astray("缓存"));
    folder.join("bot")
}

/// 自己起的名字只能是一个文件名，不能带着路径跑到别处去。
pub(crate) fn plain(name: &str) -> Result<&str, String> {
    let plain = !name.is_empty()
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    plain
        .then_some(name)
        .ok_or_else(|| format!("文件名无效：{name}"))
}

fn place(name: &str) -> Result<PathBuf, String> {
    Ok(folder().join(plain(name)?))
}

/// 别人起的名字，只留最后一段。
fn last(name: &str) -> Result<&str, String> {
    let name = name.rsplit(['/', '\\']).next().unwrap_or_default();
    if matches!(name, "" | "." | "..") {
        return Err(format!("不能用作文件名：{name}"));
    }
    Ok(name)
}

/// 下载来的、或者正要送的一个文件在本机的地址，变回路径。
fn local(src: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(src.strip_prefix("file://").unwrap_or(src));
    if !path.starts_with(folder()) && !path.starts_with(disk::outbox()) {
        return Err(format!("这不是 App 自己的文件：{src}"));
    }
    Ok(path)
}

pub(crate) fn address(path: &Path) -> String {
    format!("file://{}", path.display())
}

/// 正在写的一份：先写在旁边，写完整了才换过去，写到一半的不会被当成好的。没写成就删掉。
pub(crate) struct Draft {
    pub draft: PathBuf,
    path: PathBuf,
}

impl Draft {
    /// 要写成 `path`。同一张图可能同时在下两次，各写各的。
    pub fn new(path: &Path) -> io::Result<(Self, fs::File)> {
        static DRAFTS: AtomicU64 = AtomicU64::new(0);
        fs::create_dir_all(path.parent().expect("a file in a folder"))?;
        let turn = DRAFTS.fetch_add(1, Ordering::Relaxed);
        let one = Self {
            draft: path.with_extension(format!("{turn}.new")),
            path: path.to_owned(),
        };
        let file = fs::File::create(&one.draft)?;
        Ok((one, file))
    }

    pub fn done(self) -> io::Result<()> {
        fs::rename(&self.draft, &self.path)
    }
}

impl Drop for Draft {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.draft);
    }
}

pub(crate) fn save(path: &Path, body: &[u8]) -> io::Result<()> {
    let (draft, mut file) = Draft::new(path)?;
    file.write_all(body)?;
    draft.done()
}

/// 把 `path` 抄进 `shelf`，叫 `name`；名字有人用了就依次写上 (1)、(2)。先占住名字再抄，同时存两份也不会互相盖掉。
fn take(path: &Path, shelf: &Path, name: &str) -> io::Result<PathBuf> {
    fs::create_dir_all(shelf)?;
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    let mut to = shelf.join(name);
    let mut taken = 0;
    loop {
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&to)
        {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                taken += 1;
                to = shelf.join(format!("{stem} ({taken}){extension}"));
            }
            Err(error) => return Err(error),
            Ok(_) => break,
        }
    }
    fs::copy(path, &to).inspect_err(|_| drop(fs::remove_file(&to)))?;
    Ok(to)
}

/// 让 `path` 的内容多一个名字 `to`：同一份内容挂两个名字，不多占地方；安卓不让 App 这样做，就抄一份。电脑上打开它的
/// 程序会改它，所以也是抄的，而且只读：改了要另存，不会存在一个以后被清掉的地方。
fn name_again(path: &Path, to: &Path) -> io::Result<()> {
    if cfg!(target_os = "ios") && fs::hard_link(path, to).is_ok() {
        return Ok(());
    }
    let draft = to.with_extension("new");
    fs::copy(path, &draft)?;
    let mut permissions = fs::metadata(&draft)?.permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&draft, permissions)?;
    fs::rename(draft, to)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_download_is_seen_only_once_it_is_whole() {
        let folder = std::env::temp_dir().join(format!("lilith-files-{}", std::process::id()));
        let path = folder.join("f_1.webp");
        save(&path, b"first").unwrap();
        save(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
        fs::remove_dir_all(folder).unwrap();
    }

    /// 在别的程序里改了打开的那一份，下载来的不跟着变。
    #[test]
    fn what_another_program_opens_is_a_read_only_copy() {
        let root = std::env::temp_dir().join(format!("lilith-named-{}", std::process::id()));
        let (from, to) = (root.join("f_1"), root.join("plan.pdf"));
        save(&from, b"plan").unwrap();
        name_again(&from, &to).unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"plan");
        assert!(fs::metadata(&to).unwrap().permissions().readonly());
        assert!(!fs::metadata(&from).unwrap().permissions().readonly());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    /// 和浏览器一样：不盖掉已经在那里的，名字里有几个点也只认最后一段是种类。
    #[test]
    fn a_taken_name_gets_a_number_like_a_browser_download() {
        let root = std::env::temp_dir().join(format!("lilith-take-{}", std::process::id()));
        let from = root.join("f_1");
        save(&from, b"plan").unwrap();
        let shelf = root.join("下载");
        let names: Vec<_> = [
            "周末 计划.v2.pdf",
            "周末 计划.v2.pdf",
            "周末 计划.v2.pdf",
            "README",
            "README",
        ]
        .iter()
        .map(|name| {
            let to = take(&from, &shelf, name).unwrap();
            assert_eq!(fs::read(&to).unwrap(), b"plan");
            to.file_name().unwrap().to_string_lossy().into_owned()
        })
        .collect();
        assert_eq!(
            names,
            [
                "周末 计划.v2.pdf",
                "周末 计划.v2 (1).pdf",
                "周末 计划.v2 (2).pdf",
                "README",
                "README (1)"
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    /// 换一个 Bot 时，随包带上的她不用再放一遍。
    #[test]
    fn clearing_keeps_what_came_with_the_app() {
        let root = std::env::temp_dir().join(format!("lilith-clear-{}", std::process::id()));
        let kept = ["still.png".to_owned()];
        empty(&root, &kept).unwrap();
        for name in ["still.png", "f_1", "named/f_1/plan.pdf"] {
            save(&root.join(name), b"plan").unwrap();
        }
        empty(&root, &kept).unwrap();
        let left: Vec<_> = (fs::read_dir(&root).unwrap())
            .map(|one| one.unwrap().file_name())
            .collect();
        assert_eq!(left, ["still.png"]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn names_stay_inside_the_cache() {
        for name in ["", "..", "../key", "a/b", ".hidden", "f 1"] {
            assert!(
                place(name).is_err_and(|error| error.starts_with("文件名无效")),
                "{name}"
            );
        }
    }
}
