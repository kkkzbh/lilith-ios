//! 扫码用的相机画面：在本机认二维码，认出来就把内容交给 TSX。
//!
//! 组件 `lilith.scanner` 在哪个系统上都一样：事件 `code` 带着 `text`；相机用不了时发 `failed`，`denied` 是对方没有
//! 允许用相机，`message` 是原因。电脑上一直用不了。

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "android")]
mod camera;
#[cfg(any(target_os = "android", test))]
mod code;
#[cfg(any(target_os = "android", test))]
mod fit;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "android")]
pub use android::register;
#[cfg(target_os = "ios")]
pub use ios::register;
#[cfg(target_os = "linux")]
pub use linux::register;
