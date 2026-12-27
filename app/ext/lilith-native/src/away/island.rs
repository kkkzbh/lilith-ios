//! 灵动岛：离开 App 时她还在做事，就待在那里，说话了展开说一句。样子由安装包里的扩展画，见 `ios/island`；叫它出来的是旁边
//! 那个动态库，包里没有它、对方在设置里关了时，都当作没有灵动岛。

use std::{
    ffi::{CStr, CString, c_char, c_int, c_void},
    sync::OnceLock,
};

use objc2_foundation::NSBundle;
use serde::Serialize;

unsafe extern "C" {
    fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
    fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
    fn dlerror() -> *const c_char;
}

/// `RTLD_NOW`。
const NOW: c_int = 2;

/// 写在上面的。
#[derive(Debug, Serialize)]
pub struct Look<'a> {
    /// 她叫什么。
    pub name: &'a str,
    pub pose: Pose,
    /// 正在做什么，或者她说的话。
    pub line: &'a str,
    /// 从什么时候（毫秒）开始做的；做完了没有。
    pub since: Option<f64>,
    /// 这么多秒没有新的消息，就不知道做得怎么样了；做完了的，在锁屏上留这么久。
    pub lasts: f64,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Pose {
    Thinking,
    Working,
    Done,
}

struct Bridge {
    show: unsafe extern "C" fn(*const c_char) -> bool,
    finish: unsafe extern "C" fn(*const c_char) -> bool,
    keep: unsafe extern "C" fn(f64),
    leave: unsafe extern "C" fn(bool),
}

fn bridge() -> Option<&'static Bridge> {
    static BRIDGE: OnceLock<Option<Bridge>> = OnceLock::new();
    let opened =
        BRIDGE.get_or_init(|| {
            let folder = NSBundle::mainBundle().privateFrameworksPath()?;
            let path = format!("{folder}/LilithIsland.framework/LilithIsland");
            let path = CString::new(path).ok()?;
            // SAFETY: 都是系统的函数，名字以零结尾；打开的库一直不关。
            let library = unsafe { dlopen(path.as_ptr(), NOW) };
            if library.is_null() {
                // SAFETY: 刚失败过，有一句以零结尾的原因。
                let why = unsafe { CStr::from_ptr(dlerror()) };
                log::warn!("没有灵动岛：{}", why.to_string_lossy());
                return None;
            }
            let find = |name: &CStr| {
                // SAFETY: 同上。
                let found = unsafe { dlsym(library, name.as_ptr()) };
                (!found.is_null()).then_some(found)
            };
            // SAFETY: 四个函数的样子和 `ios/island/Bridge.swift` 里写的一样。
            unsafe {
                Some(Bridge {
                    show: std::mem::transmute::<
                        *mut c_void,
                        unsafe extern "C" fn(*const c_char) -> bool,
                    >(find(c"lilith_island_show")?),
                    finish: std::mem::transmute::<
                        *mut c_void,
                        unsafe extern "C" fn(*const c_char) -> bool,
                    >(find(c"lilith_island_finish")?),
                    keep: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(f64)>(find(
                        c"lilith_island_keep",
                    )?),
                    leave: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(bool)>(find(
                        c"lilith_island_leave",
                    )?),
                })
            }
        });
    opened.as_ref()
}

fn text(look: &Look) -> CString {
    let text = serde_json::to_string(look).unwrap_or_default();
    CString::new(text).unwrap_or_default()
}

/// 出现在灵动岛上，已经在了就换成新的。App 看得见时才叫得出来。
pub fn show(look: &Look) -> bool {
    // SAFETY: 给的是以零结尾的一段 JSON，它在返回之前读完。
    bridge().is_some_and(|bridge| unsafe { (bridge.show)(text(look).as_ptr()) })
}

/// 做完了，展开说最后的话，过一会儿收起来。她不在那里时返回 false。
pub fn finish(look: &Look) -> bool {
    // SAFETY: 同上。
    bridge().is_some_and(|bridge| unsafe { (bridge.finish)(text(look).as_ptr()) })
}

/// 刚听说她还在做：再过 `lasts` 秒没有新的消息，才算不知道做得怎么样了。
pub fn keep(lasts: f64) {
    if let Some(bridge) = bridge() {
        // SAFETY: 只有一个数。
        unsafe { (bridge.keep)(lasts) }
    }
}

/// 马上收走。
pub fn leave() {
    end(false);
}

/// 她没在做事了，也没有话要说：收走，正在说最后一句的留着。
pub fn rest() {
    end(true);
}

fn end(quiet: bool) {
    if let Some(bridge) = bridge() {
        // SAFETY: 只有一个真假值。
        unsafe { (bridge.leave)(quiet) }
    }
}
