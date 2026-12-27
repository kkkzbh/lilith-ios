//! 苹果的钥匙串。开机后解过一次锁就读得到：锁着屏时系统叫醒 App 去看有没有新的话，也要用密钥。只留在这台设备上，不进备份。

use core_foundation::{
    base::{CFType, TCFType},
    data::CFData,
    dictionary::CFDictionary,
    string::{CFString, CFStringRef},
};
use security_framework::{
    base::Error,
    passwords::{delete_generic_password, get_generic_password},
};
use security_framework_sys::{
    access_control::kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    base::{errSecDuplicateItem, errSecItemNotFound, errSecSuccess},
    item::{kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword, kSecValueData},
    keychain_item::{SecItemAdd, SecItemUpdate},
};

const SERVICE: &str = "cn.kkkzbh.lilith";

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    /// 什么时候读得到；绑定里没有这一个。
    static kSecAttrAccessible: CFStringRef;
}

pub fn read(name: &str) -> Result<Option<String>, String> {
    match get_generic_password(SERVICE, name) {
        Ok(value) => String::from_utf8(value)
            .map(Some)
            .map_err(|error| error.to_string()),
        Err(error) if error.code() == errSecItemNotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub fn write(name: &str, value: &str) -> Result<(), String> {
    // SAFETY: 都是框架里一直在的常量。
    let (which, what) = unsafe {
        (
            [
                (kSecClass, word(kSecClassGenericPassword)),
                (kSecAttrService, CFString::new(SERVICE).as_CFType()),
                (kSecAttrAccount, CFString::new(name).as_CFType()),
            ],
            [
                (
                    kSecAttrAccessible,
                    word(kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly),
                ),
                (
                    kSecValueData,
                    CFData::from_buffer(value.as_bytes()).as_CFType(),
                ),
            ],
        )
    };
    let whole = table(which.iter().chain(&what));
    // SAFETY: 参数是有效的字典；不要存好的那一项，结果给空指针。
    let mut status = unsafe { SecItemAdd(whole.as_concrete_TypeRef(), std::ptr::null_mut()) };
    if status == errSecDuplicateItem {
        let (which, what) = (table(&which), table(&what));
        // SAFETY: 同上。
        status = unsafe { SecItemUpdate(which.as_concrete_TypeRef(), what.as_concrete_TypeRef()) };
    }
    if status == errSecSuccess {
        Ok(())
    } else {
        Err(Error::from_code(status).to_string())
    }
}

pub fn remove(name: &str) -> Result<(), String> {
    match delete_generic_password(SERVICE, name) {
        Err(error) if error.code() != errSecItemNotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

/// 框架里的一个常量。
fn word(name: CFStringRef) -> CFType {
    // SAFETY: 只收这个文件里写的框架常量。
    unsafe { CFString::wrap_under_get_rule(name) }.as_CFType()
}

fn table<'a>(
    pairs: impl IntoIterator<Item = &'a (CFStringRef, CFType)>,
) -> CFDictionary<CFType, CFType> {
    let pairs: Vec<_> = pairs
        .into_iter()
        .map(|(name, value)| (word(*name), value.clone()))
        .collect();
    CFDictionary::from_CFType_pairs(&pairs)
}
