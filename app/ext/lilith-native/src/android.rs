//! 安卓上几处都要用的。

use nsh::jni::objects::JObject;

/// 整个 App 的 `Context`，哪个线程上都拿得到。
pub fn app() -> JObject<'static> {
    // SAFETY: nsh 在 App 自己的代码跑起来之前就设好了，一直不删。
    unsafe { JObject::from_raw(ndk_context::android_context().context().cast()) }
}
