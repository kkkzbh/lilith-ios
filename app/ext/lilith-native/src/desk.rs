//! 桌面上的事：有哪些窗口、怎么叠着，鼠标在哪，对方在用哪一类程序、有没有放音乐、是不是在开会。她站在窗口上、看着鼠标、
//! 什么时候开口都要用；只看程序的种类和这些开关，不看屏幕内容。
//!
//! Wayland 不把窗口告诉普通程序，KDE 上由放进窗口管理器的一段脚本告诉；别的桌面说不上来，她照样在，只是不站窗口、不看
//! 远处的鼠标。

// 别的系统上看不出在做什么
#[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
mod doing;
mod games;
#[cfg(target_os = "linux")]
mod linux;

use std::sync::{
    Mutex, MutexGuard, PoisonError,
    atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
};

use nsh_core::{JsonValue, fake::Fake, prelude::*};
use serde::Deserialize;

use crate::told::Told;
pub use doing::Doing;
pub use games::Game;

/// 桌面上的一个窗口，位置用逻辑像素，全部屏幕共用一套坐标。
#[derive(Clone, Debug, Default, Deserialize, PartialEq, JsObject)]
pub struct DeskWindow {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// 正全屏放着。
    pub full: bool,
}

/// 对方转到了一个窗口，悬浮着的（她和她旁边的）不算。
#[derive(Clone, Debug, Default, Deserialize, PartialEq, JsObject)]
pub struct Turned {
    /// 从开始听起第几次；离开又回到同一个窗口也算一次。
    pub times: u32,
    /// 那个窗口的中心。
    pub x: f64,
    pub y: f64,
}

/// 桌面上的事。
#[module]
pub struct Desk;

#[module]
impl Desk {
    /// 露在桌面上的窗口，从下往上，一直跟着变；没在听、还没听到，或者这个桌面说不上来时是 `null`。整个 App 问一次
    /// 就够。
    pub fn windows(_cx: &mut ModuleCx) -> Signal<Option<Vec<DeskWindow>>> {
        WINDOWS.follow()
    }

    /// 对方最近转到了哪个窗口，一直跟着变；没在听、还没听到时是 `null`。整个 App 问一次就够。
    pub fn turned(_cx: &mut ModuleCx) -> Signal<Option<Turned>> {
        TURNED.follow()
    }

    /// 对方在做什么，一直跟着变；没在听时什么都没有。整个 App 问一次就够。
    pub fn doing(_cx: &mut ModuleCx) -> Signal<Doing> {
        DOING.follow()
    }

    /// 对方正在玩的游戏，一直跟着变；没在听、没在玩，或者这个桌面不给窗口的画面时是 `null`。同时开着几个时只看一个，看到
    /// 它关掉。整个 App 问一次就够。
    pub fn game(_cx: &mut ModuleCx) -> Signal<Option<Game>> {
        GAME.follow()
    }

    /// 开始听桌面的动静，或者不听了。退出之前要停下，否则脚本留在窗口管理器里。
    pub async fn follow(on: bool) {
        #[cfg(target_os = "linux")]
        if !PRETENDED.load(Relaxed) {
            return linux::follow(on).await;
        }
        if !on {
            forget();
        }
    }

    /// 在她这里打完字了，把键盘还给对方刚才用着的窗口。
    pub fn give_back() {
        GIVEN.fetch_add(1, Relaxed);
        #[cfg(target_os = "linux")]
        if !PRETENDED.load(Relaxed) {
            linux::give_back();
        }
    }
}

static WINDOWS: Told<Option<Vec<DeskWindow>>> = Told::new(None);
static TURNED: Told<Option<Turned>> = Told::new(None);
static GAME: Told<Option<Game>> = Told::new(None);
static DOING: Told<Doing> = Told::new(Doing::NOTHING);
static CURSOR: Mutex<Option<[f64; 2]>> = Mutex::new(None);
/// 测试里由测试说，不问桌面。
static PRETENDED: AtomicBool = AtomicBool::new(false);
/// 还过几次键盘。
static GIVEN: AtomicU32 = AtomicU32::new(0);

fn at() -> MutexGuard<'static, Option<[f64; 2]>> {
    CURSOR.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 鼠标在桌面的哪里；说不上来时为 `None`。画她的那条线程每一帧都问，不经过界面。
pub fn cursor() -> Option<[f64; 2]> {
    *at()
}

/// 听不到了。
fn forget() {
    *at() = None;
    WINDOWS.tell(None);
    TURNED.tell(None);
    GAME.tell(None);
    DOING.tell(Doing::NOTHING);
}

/// 测试里由测试说：`windows [[…]]` 是桌面上有哪些窗口，`turned [{…}]` 是对方转到了哪个窗口，`doing [{…}]` 是对方在做
/// 什么，`game [{…}]` 是在玩什么游戏；`given []` 问还过几次键盘。
pub struct Pretend;

impl Fake for Pretend {
    fn install(&self) {
        PRETENDED.store(true, Relaxed);
        GIVEN.store(0, Relaxed);
        forget();
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        fn told<T: for<'de> Deserialize<'de>>(args: &[JsonValue]) -> Result<T, String> {
            let given = args.first().ok_or("少了参数")?;
            T::deserialize(given).map_err(|error| error.to_string())
        }
        match method {
            "windows" => WINDOWS.tell(Some(told(args)?)),
            "turned" => TURNED.tell(Some(told(args)?)),
            "doing" => DOING.tell(told(args)?),
            "game" => GAME.tell(told(args)?),
            "given" => return Ok(GIVEN.load(Relaxed).into()),
            _ => return Err("只有 windows、turned、doing、game 和 given".into()),
        }
        Ok(JsonValue::Null)
    }
}
