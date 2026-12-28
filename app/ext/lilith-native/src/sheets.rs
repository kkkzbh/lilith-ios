//! 系统自己的几页，盖在 App 上面，关掉就回来：看文件、看网页、从照片图库里挑。现在 iPhone 上用；别的系统上如实说没有。

#[cfg(target_os = "ios")]
mod ios;

#[cfg(not(target_arch = "wasm32"))]
use std::path::PathBuf;
use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, PoisonError},
};

use nsh_core::{element::NodeRef, prelude::*};
use tokio::sync::oneshot;

#[cfg(not(target_os = "ios"))]
const UNSUPPORTED: &str = "这个系统上没有";

/// 见本模块说明。
#[module]
pub struct Sheets;

/// 从图库里挑好的一个；内容还在取，照片可能还在 iCloud 上，见 [`Sheets::loaded`]。
#[derive(JsObject)]
pub struct Picked {
    pub id: u32,
    /// 它在图库里的名字，没有扩展名；系统不说时为空。
    pub name: String,
    pub video: bool,
}

/// 取好的内容，放在 App 自己的目录里，等着挪走。
#[derive(JsObject)]
pub struct Loaded {
    pub path: String,
    pub name: String,
    pub mime: String,
}

#[module]
impl Sheets {
    /// 用系统看文件的那一页打开本机的 `path`：PDF、Office、视频、声音、压缩包都认得，能分享、能标记。看起来是从 `from`
    /// 那里放大出来的。
    pub async fn view(path: String, from: Option<NodeRef>) -> Result<(), String> {
        #[cfg(target_os = "ios")]
        return ios::view(path, from).await;
        #[cfg(not(target_os = "ios"))]
        {
            let _ = (path, from);
            Err(UNSUPPORTED.into())
        }
    }

    /// 打开外面的网页：手机上有 App 认得这个网址就交给它，没有就开在这个 App 里面。
    pub async fn browse(url: String) -> Result<(), String> {
        #[cfg(target_os = "ios")]
        return ios::browse(url).await;
        #[cfg(not(target_os = "ios"))]
        {
            let _ = url;
            Err(UNSUPPORTED.into())
        }
    }

    /// 从照片图库里挑，照片和视频都行，最多 `most` 个，照挑的先后排；取消时为空。App 只看得到挑中的，不用问权限。
    pub async fn gallery(most: u32) -> Result<Vec<Picked>, String> {
        #[cfg(target_os = "ios")]
        return ios::gallery(most).await;
        #[cfg(not(target_os = "ios"))]
        {
            let _ = most;
            Err(UNSUPPORTED.into())
        }
    }

    /// 等挑中的 `id` 取好。照片缩小过、转成到处都打得开的格式，视频是原来的。只能要一次。
    pub async fn loaded(id: u32) -> Result<Loaded, String> {
        let coming = coming().as_mut().and_then(|all| all.remove(&id));
        let coming = coming.ok_or("没有挑过这一个")?;
        coming.await.map_err(|_| "没有取到".to_string())?
    }
}

type Coming = oneshot::Receiver<Result<Loaded, String>>;

/// 正在取的，按编号存。
static COMING: Mutex<Option<HashMap<u32, Coming>>> = Mutex::new(None);

fn coming() -> MutexGuard<'static, Option<HashMap<u32, Coming>>> {
    COMING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 取好的放在哪里。
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn tray() -> PathBuf {
    crate::files::folder().join("picked")
}
