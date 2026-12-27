//! Linux 上密钥放在桌面的密钥环里（Secret Service：KDE 是 KWallet，GNOME 是 Keyring），由系统的 libsecret 读写，密钥环
//! 锁着时它会请对方解锁。libsecret 用到时才加载：WebKitGTK 少不了它，装得上 App 的系统里都有。

use std::{
    ffi::{CStr, CString, c_char, c_int, c_void},
    ptr::{null, null_mut},
    sync::OnceLock,
};

use libloading::Library;

/// `SECRET_COLLECTION_DEFAULT`。
const DEFAULT: &CStr = c"default";
/// 密钥环里按它找是哪一把。
const NAME: &CStr = c"name";

/// `SecretSchema`：这是哪一类密钥。
#[repr(C)]
struct Schema {
    name: *const c_char,
    flags: c_int,
    attributes: [Attribute; 32],
    reserved: c_int,
    reserved_more: [*const c_void; 7],
}

#[derive(Clone, Copy)]
#[repr(C)]
struct Attribute {
    name: *const c_char,
    kind: c_int,
}

// SAFETY: 只有指向常量的指针。
unsafe impl Sync for Schema {}

static SCHEMA: Schema = Schema {
    name: c"cn.kkkzbh.lilith".as_ptr(),
    flags: 0,
    attributes: {
        let none = Attribute {
            name: null(),
            kind: 0,
        };
        let mut attributes = [none; 32];
        attributes[0].name = NAME.as_ptr();
        attributes
    },
    reserved: 0,
    reserved_more: [null(); 7],
};

/// `GError`。
#[repr(C)]
struct Failure {
    domain: u32,
    code: c_int,
    message: *const c_char,
}

type Lookup =
    unsafe extern "C" fn(*const Schema, *const c_void, *mut *mut Failure, ...) -> *mut c_char;
type Store = unsafe extern "C" fn(
    *const Schema,
    *const c_char,
    *const c_char,
    *const c_char,
    *const c_void,
    *mut *mut Failure,
    ...
) -> c_int;
type Clear = unsafe extern "C" fn(*const Schema, *const c_void, *mut *mut Failure, ...) -> c_int;
type Search = unsafe extern "C" fn(
    *const Schema,
    c_int,
    *const c_void,
    *mut *mut Failure,
    ...
) -> *mut c_void;

/// 要用的几个函数，后三个是 GLib 的。
struct Keyring {
    lookup: Lookup,
    store: Store,
    clear: Clear,
    search: Search,
    free_secret: unsafe extern "C" fn(*mut c_char),
    free_failure: unsafe extern "C" fn(*mut Failure),
    free_list: unsafe extern "C" fn(*mut c_void, unsafe extern "C" fn(*mut c_void)),
    let_go: unsafe extern "C" fn(*mut c_void),
}

pub fn read(name: &str) -> Result<Option<String>, String> {
    let (keyring, name) = (Keyring::open()?, text(name)?);
    let found = keyring.ask(|failure| {
        // SAFETY: 属性按 `SCHEMA` 成对给出，以空指针结尾；`Clear` 和别处的调用也一样。
        unsafe {
            (keyring.lookup)(
                &SCHEMA,
                null(),
                failure,
                NAME.as_ptr(),
                name.as_ptr(),
                null::<c_char>(),
            )
        }
    })?;
    if found.is_null() {
        return keyring.none_left(&name).map(|()| None);
    }
    // SAFETY: 找到的是一个以零结尾的字符串，读完交还给 libsecret 抹掉。
    let value = unsafe { CStr::from_ptr(found) }.to_str().map(str::to_owned);
    unsafe { (keyring.free_secret)(found) };
    value.map(Some).map_err(|error| error.to_string())
}

pub fn write(name: &str, value: &str) -> Result<(), String> {
    let (keyring, label) = (Keyring::open()?, text(&format!("Lilith {name}"))?);
    let (name, value) = (text(name)?, text(value)?);
    let kept = keyring.ask(|failure| {
        // SAFETY: 见 `read`。
        unsafe {
            (keyring.store)(
                &SCHEMA,
                DEFAULT.as_ptr(),
                label.as_ptr(),
                value.as_ptr(),
                null(),
                failure,
                NAME.as_ptr(),
                name.as_ptr(),
                null::<c_char>(),
            )
        }
    })?;
    (kept != 0)
        .then_some(())
        .ok_or_else(|| "密钥环没有收下".into())
}

pub fn remove(name: &str) -> Result<(), String> {
    let (keyring, name) = (Keyring::open()?, text(name)?);
    keyring.ask(|failure| {
        // SAFETY: 见 `read`。
        unsafe {
            (keyring.clear)(
                &SCHEMA,
                null(),
                failure,
                NAME.as_ptr(),
                name.as_ptr(),
                null::<c_char>(),
            )
        }
    })?;
    keyring.none_left(&name)
}

fn text(value: &str) -> Result<CString, String> {
    CString::new(value).map_err(|error| error.to_string())
}

impl Keyring {
    fn open() -> Result<&'static Self, String> {
        static KEYRING: OnceLock<Result<Keyring, String>> = OnceLock::new();
        KEYRING
            .get_or_init(|| {
                Self::load().map_err(|error| format!("系统里没有能用的 libsecret：{error}"))
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    fn load() -> Result<Self, libloading::Error> {
        // SAFETY: 函数的样子照 libsecret 和 GLib 的头文件；库留着不卸载，GLib 的类型注册过就不能卸。
        unsafe {
            let library: &'static Library = Box::leak(Box::new(Library::new("libsecret-1.so.0")?));
            Ok(Self {
                lookup: *library.get(b"secret_password_lookup_sync\0")?,
                store: *library.get(b"secret_password_store_sync\0")?,
                clear: *library.get(b"secret_password_clear_sync\0")?,
                search: *library.get(b"secret_password_search_sync\0")?,
                free_secret: *library.get(b"secret_password_free\0")?,
                free_failure: *library.get(b"g_error_free\0")?,
                free_list: *library.get(b"g_list_free_full\0")?,
                let_go: *library.get(b"g_object_unref\0")?,
            })
        }
    }

    /// 做一次 `call`，它没做成时把原因写在给它的地方。
    fn ask<T>(&self, call: impl FnOnce(*mut *mut Failure) -> T) -> Result<T, String> {
        let mut failure = null_mut::<Failure>();
        let answer = call(&mut failure);
        if failure.is_null() {
            return Ok(answer);
        }
        // SAFETY: 不为空时是一个 `GError`，用完由这里放掉。
        let message = unsafe { CStr::from_ptr((*failure).message) }
            .to_string_lossy()
            .into_owned();
        unsafe { (self.free_failure)(failure) };
        Err(format!("密钥环用不了：{message}"))
    }

    /// 密钥环里已经没有 `name`。没拿到、没删掉却还找得到，是密钥环锁着，对方没有解锁。
    fn none_left(&self, name: &CStr) -> Result<(), String> {
        let found = self.ask(|failure| {
            // SAFETY: 见 `read`。
            unsafe {
                (self.search)(
                    &SCHEMA,
                    0,
                    null(),
                    failure,
                    NAME.as_ptr(),
                    name.as_ptr(),
                    null::<c_char>(),
                )
            }
        })?;
        if found.is_null() {
            return Ok(());
        }
        // SAFETY: 找到的是一串 GObject，用完由这里放掉。
        unsafe { (self.free_list)(found, self.let_go) };
        Err("密钥环锁着，没有解锁".into())
    }
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    /// 在另外一个进程里跑正在跑的这个用例，`around` 是包在外面的命令；已经在里面时返回 true。
    fn apart(around: &[&str], bus: Option<&str>) -> bool {
        const INSIDE: &str = "LILITH_TEST_APART";
        if std::env::var_os(INSIDE).is_some() {
            return true;
        }
        let test = std::thread::current().name().unwrap().to_owned();
        let program = std::env::current_exe().unwrap();
        let mut command = Command::new(around.first().copied().unwrap_or("env"));
        command.args(around.iter().skip(1)).arg(program);
        command.args(["--exact", &test]).env(INSIDE, "1");
        if let Some(bus) = bus {
            command.env("DBUS_SESSION_BUS_ADDRESS", bus);
        }
        assert!(command.status().unwrap().success());
        false
    }

    /// 让假的密钥环做一件事，见 `tests/keyring.py`。
    fn keyring(method: &str, arguments: &[&str]) {
        let status = Command::new("gdbus")
            .args(["call", "--session", "-d", "org.freedesktop.secrets"])
            .args(["-o", "/org/freedesktop/secrets", "-m", method])
            .args(arguments)
            .status();
        assert!(status.unwrap().success());
    }

    #[test]
    fn a_key_is_kept_until_it_is_removed_and_a_locked_keyring_says_so() {
        let fake = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/keyring.py");
        if !apart(&["dbus-run-session", "--", "python3", fake], None) {
            return;
        }
        assert_eq!(read("account"), Ok(None));
        write("account", "旧的").unwrap();
        write("account", "新的").unwrap();
        assert_eq!(read("account").unwrap().as_deref(), Some("新的"));
        assert_eq!(read("别的"), Ok(None));

        let lock = || {
            let everything = "['/org/freedesktop/secrets/collection/a']";
            keyring("org.freedesktop.Secret.Service.Lock", &[everything]);
        };
        lock();
        assert_eq!(
            read("account").unwrap().as_deref(),
            Some("新的"),
            "对方解了锁"
        );
        lock();
        keyring("cn.kkkzbh.FakeKeyring.Answer", &["false"]);
        for refused in [read("account").map(drop), remove("account")] {
            assert_eq!(refused, Err("密钥环锁着，没有解锁".into()));
        }
        assert!(write("account", "更新的").is_err());

        keyring("cn.kkkzbh.FakeKeyring.Answer", &["true"]);
        assert_eq!(read("account").unwrap().as_deref(), Some("新的"));
        remove("account").unwrap();
        remove("account").unwrap();
        assert_eq!(read("account"), Ok(None));
    }

    #[test]
    fn a_computer_without_a_keyring_keeps_nothing() {
        if !apart(&[], Some("unix:path=/nonexistent")) {
            return;
        }
        for refused in [read("account").map(drop), write("account", "k")] {
            let message = refused.unwrap_err();
            assert!(message.starts_with("密钥环用不了："), "{message}");
        }
    }
}
