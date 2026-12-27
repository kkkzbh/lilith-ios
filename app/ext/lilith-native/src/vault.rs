//! 密钥放在哪：苹果设备是系统钥匙串，安卓是 Android Keystore，Linux 是桌面的密钥环。没有这样一个地方时就存不了，不会
//! 改存成普通文件。

use std::{
    collections::BTreeMap,
    sync::{Mutex, MutexGuard},
};

use nsh_core::{JsonValue, fake::Fake, prelude::*};

/// 存放密钥的地方。
#[module]
pub struct Vault;

#[module]
impl Vault {
    /// 读出 `name`；没有存过时为 null。
    pub fn read(name: String) -> Result<Option<String>, String> {
        match &mut *memory() {
            Some(kept) => Ok(kept.open()?.get(&name).cloned()),
            None => store::read(&name),
        }
    }

    /// 存下 `name`，换掉原来的。
    pub fn write(name: String, value: String) -> Result<(), String> {
        match &mut *memory() {
            Some(kept) => {
                kept.open()?.insert(name, value);
                Ok(())
            }
            None => store::write(&name, &value),
        }
    }

    /// 删掉 `name`，没有存过也算成功。
    pub fn remove(name: String) -> Result<(), String> {
        match &mut *memory() {
            Some(kept) => {
                kept.open()?.remove(&name);
                Ok(())
            }
            None => store::remove(&name),
        }
    }
}

/// 跑测试时密钥只在内存里，碰不到真的；平时是 `None`。
static MEMORY: Mutex<Option<Pretend>> = Mutex::new(None);

/// 测试里的钥匙串。
#[derive(Default)]
struct Pretend {
    kept: BTreeMap<String, String>,
    locked: bool,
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

/// 测试里顶替钥匙串：`read [name]` 看现在存着什么，`lock [true | false]` 锁上和解锁。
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
            _ => Err(format!(
                "只能 read [name] 或 lock [true | false]，没有 {method}"
            )),
        }
    }
}

#[cfg(target_vendor = "apple")]
mod store {
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    const SERVICE: &str = "cn.kkkzbh.lilith";
    /// `errSecItemNotFound`。
    const NOT_FOUND: i32 = -25300;

    pub fn read(name: &str) -> Result<Option<String>, String> {
        match get_generic_password(SERVICE, name) {
            Ok(value) => String::from_utf8(value)
                .map(Some)
                .map_err(|error| error.to_string()),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn write(name: &str, value: &str) -> Result<(), String> {
        set_generic_password(SERVICE, name, value.as_bytes()).map_err(|error| error.to_string())
    }

    pub fn remove(name: &str) -> Result<(), String> {
        match delete_generic_password(SERVICE, name) {
            Err(error) if error.code() != NOT_FOUND => Err(error.to_string()),
            _ => Ok(()),
        }
    }
}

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
