//! 对方用什么听。蓝牙耳机和显示器的音箱闲几秒就睡着，再出声时要重新接通，接通之前放的声音全丢了，所以开口前先放一段听不见的
//! 声音把它叫醒，等到接通了再说。叫醒后接着放一阵，聊着的时候不用每句都等。
//!
//! 只有 Linux 上看得到接没接通；别的系统上当作醒着。

#[cfg(target_os = "linux")]
mod linux;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};

use nsh_core::{JsonValue, fake::Fake, prelude::*};

/// 对方用来听的设备。
#[module]
pub struct Ears;

#[module]
impl Ears {
    /// 叫醒它：对方听得见了才完成，本来就醒着时马上完成，之后一阵子都让它醒着。
    pub async fn wake() {
        WOKEN.fetch_add(1, Relaxed);
        #[cfg(target_os = "linux")]
        if !PRETENDED.load(Relaxed) {
            linux::wake().await;
        }
    }
}

/// 测试里不碰真的设备。
static PRETENDED: AtomicBool = AtomicBool::new(false);
static WOKEN: AtomicU32 = AtomicU32::new(0);

/// 测试里一叫就醒，`woken []` 问叫过几次。
pub struct Pretend;

impl Fake for Pretend {
    fn install(&self) {
        PRETENDED.store(true, Relaxed);
        WOKEN.store(0, Relaxed);
    }

    fn call(&self, method: &str, _: &[JsonValue]) -> Result<JsonValue, String> {
        match method {
            "woken" => Ok(WOKEN.load(Relaxed).into()),
            _ => Err("只能问 woken".into()),
        }
    }
}
