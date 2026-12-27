//! 存东西的两个地方：正要送的附件，和电脑的“下载”文件夹。跑测试时都在临时目录里，碰不到真的，还能假装盘满了。

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use nsh_core::{JsonValue, fake::Fake};

/// 正要送的附件放在哪。
pub fn outbox() -> PathBuf {
    nsh_core::data_dir()
        .unwrap_or_else(temporary)
        .join("outbox")
}

/// 电脑的“下载”文件夹；手机上没有。
pub fn downloads() -> Option<PathBuf> {
    if pretending() {
        return Some(temporary().join("downloads"));
    }
    #[cfg(any(target_os = "ios", target_os = "android"))]
    return None;
    // 没设置过这几个文件夹的桌面上，和浏览器一样用家目录里的 Downloads
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    dirs::download_dir().or_else(|| Some(dirs::home_dir()?.join("Downloads")))
}

/// 系统没有给目录时（例如没有界面的测试里）用的，只在这次运行里有效。
pub fn temporary() -> PathBuf {
    std::env::temp_dir().join(format!("lilith-{}", std::process::id()))
}

/// 测试里假装盘满了时写不了，假装盘很慢时一直等着。
pub fn writable() -> io::Result<()> {
    while matches!(*pretend(), Some(Pretend { slow: true, .. })) {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    match *pretend() {
        Some(Pretend { full: true, .. }) => Err(io::ErrorKind::StorageFull.into()),
        _ => Ok(()),
    }
}

#[derive(Clone, Copy, Default)]
struct Pretend {
    full: bool,
    slow: bool,
}

/// 平时是 `None`。
static PRETEND: Mutex<Option<Pretend>> = Mutex::new(None);

/// 正在测试里。
pub fn pretending() -> bool {
    pretend().is_some()
}

fn pretend() -> MutexGuard<'static, Option<Pretend>> {
    PRETEND.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 测试里顶替电脑的盘：`fill [是不是满了]`；`slow [是不是写得很慢]`，改成假之前什么都写不完；`make [名字, 内容]` 在电脑上放一个文件，返回它的路径，内容是数字时有那么大；
/// `outbox`、`downloads` 看两个地方现在各有哪些文件。
pub struct Shelf;

impl Fake for Shelf {
    fn install(&self) {
        *pretend() = Some(Pretend::default());
        #[cfg(target_os = "linux")]
        sweep();
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        let shelf = match (method, args) {
            ("fill", [JsonValue::Bool(full)]) => {
                pretend().get_or_insert_default().full = *full;
                return Ok(JsonValue::Null);
            }
            ("slow", [JsonValue::Bool(slow)]) => {
                pretend().get_or_insert_default().slow = *slow;
                return Ok(JsonValue::Null);
            }
            ("make", [JsonValue::String(name), content]) => {
                let made = temporary().join("computer").join(name);
                return make(&made, content)
                    .map(|()| made.to_string_lossy().into())
                    .map_err(|error| error.to_string());
            }
            ("outbox", []) => temporary().join("outbox"),
            ("downloads", []) => temporary().join("downloads"),
            _ => {
                return Err(
                    "只能 fill、slow [true | false]、make [名字, 内容]、outbox、downloads".into(),
                );
            }
        };
        let mut names: Vec<_> = fs::read_dir(shelf)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        Ok(names.into_iter().map(JsonValue::String).collect())
    }
}

/// 跑测试的程序都是直接停掉的，来不及收拾；临时目录多半在内存里，由后来的替它们删掉。
#[cfg(target_os = "linux")]
fn sweep() {
    for entry in (fs::read_dir(std::env::temp_dir()).into_iter().flatten()).flatten() {
        let name = entry.file_name();
        let owner = (name.to_str())
            .and_then(|name| name.strip_prefix("lilith-"))
            .and_then(|pid| pid.parse::<u32>().ok());
        if owner.is_some_and(|pid| !Path::new(&format!("/proc/{pid}")).exists()) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn make(path: &Path, content: &JsonValue) -> io::Result<()> {
    fs::create_dir_all(path.parent().expect("a file in a folder"))?;
    match content.as_u64() {
        // 全是零，不真占那么大地方
        Some(size) => fs::File::create(path)?.set_len(size),
        None => fs::write(path, content.as_str().unwrap_or_default()),
    }
}
