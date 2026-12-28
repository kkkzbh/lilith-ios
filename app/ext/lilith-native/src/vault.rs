//! 密钥放在哪：苹果设备是系统钥匙串，安卓是 Android Keystore，Linux 是桌面的密钥环。没有这样一个地方时就存不了，不会
//! 改存成普通文件。

use std::{
    collections::BTreeMap,
    sync::{Mutex, MutexGuard},
    thread,
    time::Duration,
};

use nsh_core::{JsonValue, fake::Fake, prelude::*};
use tokio::sync::oneshot;

/// 存放密钥的地方。桌面的密钥环是另一个程序，也许要等对方解锁：都在别的线程里问，界面照样动。
#[module]
pub struct Vault;

#[module]
impl Vault {
    /// 读出 `name`；没有存过时为 null。
    pub async fn read(name: String) -> Result<Option<String>, String> {
        aside(move || read(&name)).await
    }

    /// 存下 `name`，换掉原来的。
    pub async fn write(name: String, value: String) -> Result<(), String> {
        aside(move || match &mut *answering() {
            Some(kept) => {
                kept.open()?.insert(name, value);
                Ok(())
            }
            None => store::write(&name, &value),
        })
        .await
    }

    /// 删掉 `name`，没有存过也算成功。
    pub async fn remove(name: String) -> Result<(), String> {
        aside(move || match &mut *answering() {
            Some(kept) => {
                kept.open()?.remove(&name);
                Ok(())
            }
            None => store::remove(&name),
        })
        .await
    }
}

/// 当场读出 `name`，会等到放密钥的地方回答；没有存过时为 `None`。
pub fn read(name: &str) -> Result<Option<String>, String> {
    match &mut *answering() {
        Some(kept) => Ok(kept.open()?.get(name).cloned()),
        None => store::read(name),
    }
}

/// 在别的线程里做 `work`。
async fn aside<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tell, told) = oneshot::channel();
    thread::Builder::new()
        .name("vault".into())
        .spawn(move || drop(tell.send(work())))
        .map_err(|error| error.to_string())?;
    told.await
        .unwrap_or_else(|_| Err("读写密钥时出错了".into()))
}

/// 跑测试时密钥只在内存里，碰不到真的；平时是 `None`。
static MEMORY: Mutex<Option<Pretend>> = Mutex::new(None);

/// 测试里的钥匙串。
#[derive(Default)]
struct Pretend {
    kept: BTreeMap<String, String>,
    locked: bool,
    /// 一直不回答。
    silent: bool,
}

impl Pretend {
    fn open(&mut self) -> Result<&mut BTreeMap<String, String>, String> {
        if self.locked {
            return Err("密钥环锁着，没有解锁".into());
        }
        Ok(&mut self.kept)
    }
}

fn memory() -> MutexGuard<'static, Option<Pretend>> {
    MEMORY.lock().unwrap_or_else(|error| error.into_inner())
}

/// 等测试里的那个肯回答了再问它。
fn answering() -> MutexGuard<'static, Option<Pretend>> {
    loop {
        let memory = memory();
        if !memory.as_ref().is_some_and(|kept| kept.silent) {
            return memory;
        }
        drop(memory);
        thread::sleep(Duration::from_millis(5));
    }
}

/// 测试里顶替钥匙串：`read [name]` 看现在存着什么，`lock [true | false]` 锁上和解锁，`silence [true | false]` 不回答和接着
/// 回答。
pub struct MemoryVault;

impl Fake for MemoryVault {
    fn install(&self) {
        *memory() = Some(Pretend::default());
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        let mut memory = memory();
        let pretend = memory.as_mut().ok_or("没有顶替钥匙串")?;
        match (method, args) {
            ("read", [JsonValue::String(name)]) => Ok(pretend
                .kept
                .get(name)
                .map_or(JsonValue::Null, |value| value.clone().into())),
            ("lock", [JsonValue::Bool(locked)]) => {
                pretend.locked = *locked;
                Ok(JsonValue::Null)
            }
            ("silence", [JsonValue::Bool(silent)]) => {
                pretend.silent = *silent;
                Ok(JsonValue::Null)
            }
            _ => Err(format!(
                "只能 read [name]、lock [true | false] 或 silence [true | false]，没有 {method}"
            )),
        }
    }
}

#[cfg(target_vendor = "apple")]
#[path = "vault/apple.rs"]
mod store;

#[cfg(target_os = "android")]
#[path = "vault/android.rs"]
mod store;

#[cfg(target_os = "linux")]
#[path = "vault/linux.rs"]
mod store;

#[cfg(not(any(target_vendor = "apple", target_os = "android", target_os = "linux")))]
mod store {
    const UNSUPPORTED: &str = "这个系统上还不能存密钥";

    pub fn read(_name: &str) -> Result<Option<String>, String> {
        Err(UNSUPPORTED.into())
    }

    pub fn write(_name: &str, _value: &str) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }

    pub fn remove(_name: &str) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
}
