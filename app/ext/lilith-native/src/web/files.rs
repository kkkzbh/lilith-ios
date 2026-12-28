//! 网页上的 [`Files`]：和 Bot 同一个网站，图片和语音直接用它的网址，由浏览器取、浏览器存。她的动作文件由画她的那边整份读，
//! 所以下载下来放在内存里。

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use nsh_core::{platform::clipboard::data_uri, prelude::*};

/// 从 Bot 下载的文件。
#[module]
pub struct Files;

/// 用过的地址，按名字存。
static KNOWN: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
/// 整份读进来的，按地址存。
static WHOLE: Mutex<Option<HashMap<String, Arc<[u8]>>>> = Mutex::new(None);

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `src` 的内容，下载过才有。
pub(crate) fn content(src: &str) -> Option<Arc<[u8]>> {
    lock(&WHOLE).as_ref()?.get(src).cloned()
}

/// 名字 `name` 的那个从现在起在 `src`。
pub(crate) fn known(name: String, src: String) {
    lock(&KNOWN).get_or_insert_default().insert(name, src);
}

async fn get(url: &str) -> Result<Vec<u8>, String> {
    let answer = fetch(url.to_owned()).await?;
    match answer.status() {
        200..300 => Ok(answer.body),
        404 | 410 => Err("文件已经不在了".into()),
        status => Err(format!("下载失败（{status}）")),
    }
}

#[module]
impl Files {
    pub fn cached(name: String) -> Option<String> {
        lock(&KNOWN).as_ref()?.get(&name).cloned()
    }

    pub async fn download(
        url: String,
        _key: String,
        name: String,
        _size: Option<f64>,
    ) -> Result<String, JsError> {
        if name.ends_with(".bin") && content(&url).is_none() {
            let body = get(&url).await.map_err(JsError::Error)?;
            lock(&WHOLE)
                .get_or_insert_default()
                .insert(url.clone(), body.into());
        }
        known(name, url.clone());
        Ok(url)
    }

    pub fn passed(_name: String) -> f64 {
        0.0
    }

    pub async fn unpack() -> Result<Option<String>, String> {
        Ok(None)
    }

    pub async fn named(src: String, _name: String) -> Result<String, String> {
        Ok(src)
    }

    pub async fn save(_src: String, _to: String) -> Result<(), String> {
        Err("网页上由浏览器存".into())
    }

    pub async fn album(_src: String, _video: bool) -> Result<(), String> {
        Err("这台设备上存不进相册".into())
    }

    pub async fn take(_src: String, _name: String) -> Result<String, String> {
        Err("网页上由浏览器存".into())
    }

    pub async fn read(src: String) -> Result<String, String> {
        String::from_utf8(get(&src).await?).map_err(|error| error.to_string())
    }

    pub async fn picture(src: String) -> Result<String, String> {
        Ok(data_uri("", &get(&src).await?))
    }

    pub fn clear() -> Result<(), String> {
        *lock(&KNOWN) = None;
        *lock(&WHOLE) = None;
        Ok(())
    }
}
