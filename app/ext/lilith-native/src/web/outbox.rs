//! 网页上的 [`Outbox`]：内容交给浏览器存、由浏览器送，见 `js/outbox.js`。

use js_sys::{Array, Uint8Array};
use nsh_core::{picker::image_size, prelude::*};

use crate::files;

/// 一个文件最大多大，和 Bot 收下的一样。
const MOST_BYTES: usize = 512 << 20;

mod browser {
    use js_sys::{Array, Uint8Array};
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen(module = "/js/outbox.js")]
    extern "C" {
        #[wasm_bindgen(catch)]
        pub async fn keep(key: &str, content: &Uint8Array, mime: &str) -> Result<JsValue, JsValue>;
        pub fn kept(key: &str) -> Option<String>;
        pub fn sent(key: &str) -> Option<String>;
        pub fn discard(keys: Vec<String>);
        pub async fn tidy(keys: Vec<String>);
        #[wasm_bindgen(catch)]
        pub async fn send(
            key: &str,
            url: &str,
            headers: Array,
            body: Option<String>,
        ) -> Result<JsValue, JsValue>;
        pub fn passed(key: &str) -> f64;
        pub fn stop(key: &str);
    }

    /// 浏览器说的原因。
    pub fn reason(error: &JsValue) -> String {
        match error.dyn_ref::<js_sys::Error>() {
            Some(error) => error.message().into(),
            None => format!("{error:?}"),
        }
    }
}

/// 收下来的附件，按编号存。
#[module]
pub struct Outbox;

/// 收好的一份。
#[derive(JsObject)]
pub struct Kept {
    pub src: String,
    pub size: u32,
    pub mime: String,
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
    pub async fn keep(name: String, content: Vec<u8>, mime: String) -> Result<Kept, String> {
        if content.len() > MOST_BYTES {
            return Err("超过 512 MB".into());
        }
        let picture = (mime.starts_with("image/"))
            .then(|| image_size(&content))
            .flatten()
            .map(|size| Picture {
                width: size.width.0,
                height: size.height.0,
            });
        let size = content.len() as u32;
        let src = browser::keep(&name, &Uint8Array::from(&content[..]), &mime)
            .await
            .map_err(|error| browser::reason(&error))?;
        Ok(Kept {
            src: src.as_string().unwrap_or_default(),
            size,
            mime,
            picture,
        })
    }

    pub async fn copy(_name: String, _from: String, _mime: Option<String>) -> Result<Kept, String> {
        Err("网页上读不到电脑里的路径".into())
    }

    pub async fn adopt(_name: String, _from: String, _mime: String) -> Result<Kept, String> {
        Err("这不是从图库里取来的".into())
    }

    pub fn send(
        name: String,
        api: String,
        _key: String,
        called: String,
        mime: String,
    ) -> Later<Answer> {
        let headers = [("Content-Type", mime), ("X-File-Name", called)];
        sending(name, format!("{api}/files"), headers.to_vec(), None)
    }

    pub fn post(name: String, url: String, _key: String, body: String) -> Later<Answer> {
        let headers = vec![("Content-Type", "application/json".into())];
        sending(name, url, headers, Some(body))
    }

    pub fn passed(name: String) -> f64 {
        browser::passed(&name)
    }

    pub fn stop(name: String) {
        browser::stop(&name);
    }

    pub fn kept(name: String) -> Option<String> {
        browser::kept(&name)
    }

    pub async fn sent(name: String, cached: String) -> Result<String, String> {
        let src = browser::sent(&name).ok_or("文件已经不在了")?;
        files::known(cached, src.clone());
        Ok(src)
    }

    pub fn discard(names: Vec<String>) {
        browser::discard(names);
    }

    pub async fn tidy(keep: Vec<String>) {
        browser::tidy(keep).await;
    }
}

fn sending(
    name: String,
    url: String,
    headers: Vec<(&'static str, String)>,
    body: Option<String>,
) -> Later<Answer> {
    Later::new(async move {
        let headers = headers
            .into_iter()
            .map(|(name, value)| Array::of2(&name.into(), &value.into()))
            .collect();
        let answer = browser::send(&name, &url, headers, body)
            .await
            .map_err(|error| JsError::Error(browser::reason(&error)))?;
        if answer.is_null() {
            return Err(JsError::Error("文件已经不在了".into()).with_code("unreadable"));
        }
        let answer = Array::from(&answer);
        Ok(Answer {
            status: answer.get(0).as_f64().unwrap_or_default() as u32,
            body: answer.get(1).as_string().unwrap_or_default(),
        })
    })
}
