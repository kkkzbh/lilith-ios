//! App 开在哪台设备上。

use nsh_core::prelude::*;

/// 见本模块说明。
#[module]
pub struct Device;

#[module]
impl Device {
    /// 对方在设备列表里认得出它的名字：电脑是主机名，iPhone 是哪一款（它自己的名字系统不告诉 App）。说不上来时为 null。
    ///
    /// `os` 是界面以为自己开在哪种系统上：测试在电脑上扮演手机，那时就说不上来。
    pub fn name(os: String) -> Option<String> {
        #[cfg(target_os = "linux")]
        return (os == "linux")
            .then(|| std::fs::read_to_string("/proc/sys/kernel/hostname").ok())
            .flatten()
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty());
        #[cfg(target_os = "ios")]
        return (os == "ios").then(ios::model).flatten();
        #[cfg(not(any(target_os = "linux", target_os = "ios")))]
        {
            let _ = os;
            None
        }
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::{CStr, c_char, c_int, c_void};

    use objc2::{
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject},
    };
    use objc2_foundation::NSString;

    #[link(name = "UniformTypeIdentifiers", kind = "framework")]
    unsafe extern "C" {}

    unsafe extern "C" {
        fn sysctlbyname(
            name: *const c_char,
            value: *mut c_void,
            size: *mut usize,
            new: *const c_void,
            new_size: usize,
        ) -> c_int;
    }

    /// 例如 `iPhone 13 Pro Max`。系统认得每个型号的编号，新出的不用另外记。
    pub fn model() -> Option<String> {
        let code = NSString::from_str(&code()?);
        let class = AnyClass::get(c"UTType")?;
        let tag = NSString::from_str("com.apple.device-model-code");
        let whatever: Option<&AnyObject> = None;
        // SAFETY: 文档里的方法，没有登记过的编号返回空的。
        let name: Option<Retained<NSString>> = unsafe {
            let kind: Option<Retained<AnyObject>> =
                msg_send![class, typeWithTag: &*code, tagClass: &*tag, conformingToType: whatever];
            msg_send![&*kind?, localizedDescription]
        };
        name.map(|name| name.to_string())
    }

    /// 型号的编号，例如 `iPhone14,3`。
    fn code() -> Option<String> {
        let mut code = [0_u8; 64];
        let mut size = code.len();
        // SAFETY: 名字以零结尾，写到 `code` 里，最多 `size` 个字节。
        let read = unsafe {
            sysctlbyname(
                c"hw.machine".as_ptr(),
                code.as_mut_ptr().cast(),
                &raw mut size,
                std::ptr::null(),
                0,
            )
        };
        let code = CStr::from_bytes_until_nul(&code).ok()?;
        (read == 0).then(|| code.to_string_lossy().into_owned())
    }
}
