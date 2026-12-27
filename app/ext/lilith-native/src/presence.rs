//! 对方在不在电脑跟前：键盘鼠标停了一阵算离开，看视频这类占着屏幕的不算。没人在旁边时她不出声；画还照样画，对方可能
//! 正看着她，只是没动手。
//!
//! 手机和平板没人用时自己会锁屏，App 就看不见了，不用另外判断。

#[cfg(target_os = "linux")]
mod linux;

use std::sync::Once;

use nsh_core::{JsonValue, fake::Fake, prelude::*};

use crate::told::Told;

/// 对方在不在。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PropEnum)]
pub enum Whereabouts {
    /// 在用，或者刚停下不久。
    Here,
    /// 好一阵没碰键盘鼠标了。
    Away,
    /// 这个系统说不上来。
    #[default]
    Unsupported,
}

/// 对方在不在电脑跟前。
#[module]
pub struct Presence;

#[module]
impl Presence {
    /// 对方现在在不在，之后跟着变。键盘鼠标停了一分钟就是 "away"，看视频这类占着屏幕的不算；手机和平板上，还有系统
    /// 说不上来时，一直是 "unsupported"。
    pub fn state(_cx: &mut ModuleCx) -> Signal<Whereabouts> {
        #[cfg(target_os = "linux")]
        ASKED.call_once(|| linux::follow(|now| NOW.tell(now)));
        NOW.follow()
    }
}

static NOW: Told<Whereabouts> = Told::new(Whereabouts::Unsupported);
/// 问过系统了；测试里不问。
static ASKED: Once = Once::new();

/// 测试里由测试说对方在哪，`set ["here" | "away" | "unsupported"]`。
pub struct Pretend;

impl Pretend {
    pub fn tell(now: Whereabouts) {
        ASKED.call_once(|| ());
        NOW.tell(now);
    }
}

impl Fake for Pretend {
    fn install(&self) {
        Self::tell(Whereabouts::default());
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        let now = match (method, args.first().and_then(JsonValue::as_str)) {
            ("set", Some("here")) => Whereabouts::Here,
            ("set", Some("away")) => Whereabouts::Away,
            ("set", Some("unsupported")) => Whereabouts::Unsupported,
            _ => return Err(r#"只能 set ["here" | "away" | "unsupported"]"#.into()),
        };
        Self::tell(now);
        Ok(JsonValue::Null)
    }
}
