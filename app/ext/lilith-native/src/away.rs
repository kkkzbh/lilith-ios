//! App 看不见以后：正在送的先送完，她说了话发系统通知，到点的提醒由系统按时响。只有 iPhone 要这样，别的系统上什么也不做。
//!
//! 系统只给离开的 App 几十秒，之后就让它停下。能用的有三样：
//!
//! - 离开时把几个请求交给系统的传输服务，由它替 App 等着；Bot 等到她说了话才回答，系统这时叫醒 App 发通知。等着要费电，只在
//!   有事正在做的时候等。离开以后才交出去的请求系统会往后拖，所以走之前一次交出几个，一个等一句。
//! - 系统看情况偶尔叫醒 App 去问一次，什么时候由系统定。
//! - 提醒的时间早就知道，提前交给系统的闹钟，连不上网也准时。
//!
//! 离开时她还在做事，就待在灵动岛上。
//!
//! 要不要提醒由 Bot 判断，见约定里的 `AppNews`。

#[cfg(target_os = "ios")]
mod ios;

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};

use crate::told::Told;

#[cfg(target_os = "ios")]
pub use ios::{active, install, left};

/// App 看得见时知道的，离开以后从这里接着。
#[derive(JsObject, Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Known {
    /// 对话到哪一条了。
    pub seq: f64,
    /// 还在送的消息的编号。
    pub sending: Vec<String>,
    /// 正在回话，或者有任务在做。
    pub busy: bool,
}

/// 她正在做的事，灵动岛上写的就是这些。
#[derive(JsObject, Clone, Debug)]
pub struct AtWork {
    /// 她叫什么。
    pub name: String,
    /// 只是在想，还没动手。
    pub thinking: bool,
    /// 在做什么。
    pub line: String,
    /// 从什么时候（毫秒）开始做的。
    pub since: f64,
}

/// App 看不见以后的事。
#[module]
pub struct Away;

#[module]
impl Away {
    /// 记下现在知道的，看得见时变了就说。
    pub fn know(known: Known) {
        #[cfg(target_os = "ios")]
        ios::know(known);
        #[cfg(not(target_os = "ios"))]
        let _ = known;
    }

    /// 她正在做什么，变了就说；没在做事时为 null。看得见时只是记着，离开时还在做才出现在灵动岛上。
    pub fn doing(doing: Option<AtWork>) {
        #[cfg(target_os = "ios")]
        ios::doing(doing);
        #[cfg(not(target_os = "ios"))]
        let _ = doing;
    }

    /// 向 Bot 重新要一遍接下来的提醒，交给系统的闹钟。
    pub fn remind() {
        #[cfg(target_os = "ios")]
        ios::remind();
    }

    /// 和这个 Bot 没有关系了：闹钟和通知都收走。
    pub fn forget() {
        #[cfg(target_os = "ios")]
        ios::forget();
    }

    /// App 看不见、系统也不再给工夫了，要马上停手。看不见以后先还是 false，剩下的事可以做完。没有这回事的系统上一直是
    /// true：看不见就该停手。
    pub fn over(_cx: &mut ModuleCx) -> Signal<bool> {
        OVER.follow()
    }

    /// 对方点了几次这里发的通知，打开 App 的那一次也算。
    pub fn pressed(_cx: &mut ModuleCx) -> Signal<u32> {
        PRESSED.follow()
    }
}

static OVER: Told<bool> = Told::new(cfg!(not(target_os = "ios")));
static PRESSED: Told<u32> = Told::new(0);

/// Bot 的回答，见约定的 `AppNews`。
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
#[derive(Clone, Debug, Deserialize)]
struct News {
    name: String,
    seq: f64,
    #[serde(default)]
    restarted: bool,
    notices: Vec<Notice>,
    busy: bool,
    arriving: bool,
    reminders: Vec<Reminder>,
    next: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
struct Notice {
    seq: f64,
    text: String,
    due: Option<Due>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Due {
    id: String,
    at: f64,
}

#[derive(Clone, Debug, Deserialize)]
struct Reminder {
    id: String,
    title: String,
    times: Vec<f64>,
}

/// 系统的闹钟里的一次。
#[cfg_attr(not(any(target_os = "ios", test)), allow(dead_code))]
#[derive(Clone, Debug, PartialEq)]
struct Ring {
    due: Due,
    title: String,
}

/// 系统最多留 64 个没响的，给别的通知留一点。
const RINGS: usize = 60;
/// 响过这么久（毫秒）的闹钟就不用再记得：Bot 说它到点了的那句早该来了。
const REMEMBERED_MS: f64 = 24.0 * 3_600_000.0;

/// 离开以后要记着的；App 可能被系统关掉，所以存在盘上。
#[cfg_attr(not(any(target_os = "ios", test)), allow(dead_code))]
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Kept {
    known: Known,
    /// 已经提醒到哪一条了。
    told: f64,
    /// 发了几条通知还没看。
    unseen: u32,
    /// 交给闹钟的。
    rings: Vec<Due>,
}

#[cfg_attr(not(any(target_os = "ios", test)), allow(dead_code))]
impl Kept {
    /// 从哪一条往后问。
    fn after(&self) -> f64 {
        self.known.seq.max(self.told)
    }

    /// 看得见时知道的变了。
    fn know(&mut self, known: Known) {
        if known.seq < self.known.seq {
            // Bot 的消息重新从头编号了
            self.told = 0.0;
        }
        self.known = known;
    }

    /// 收下 Bot 的回答，给出还没发过通知的。几个请求等到的有重复的，闹钟响过的也不再说。
    fn take(&mut self, news: &News) -> Vec<Notice> {
        if news.restarted && self.known.seq > 0.0 {
            // 几个请求都会这么说，只有头一个要从头算
            (self.known.seq, self.told) = (0.0, 0.0);
            return self.fresh(news, 0.0);
        }
        let after = self.after();
        if after == 0.0 && self.known.sending.is_empty() {
            // 对话到哪一条了都不知道，就分不出哪些是新的
            self.told = news.seq;
            return Vec::new();
        }
        self.fresh(news, after)
    }

    /// 比 `after` 新的里面，闹钟没响过的。
    fn fresh(&mut self, news: &News, after: f64) -> Vec<Notice> {
        let rung = |due: &Due| self.rings.contains(due);
        let fresh: Vec<_> = (news.notices.iter())
            .filter(|notice| notice.seq > after && !notice.due.as_ref().is_some_and(rung))
            .cloned()
            .collect();
        let latest = news.notices.iter().map(|notice| notice.seq);
        self.told = latest.fold(self.told, f64::max);
        self.unseen += fresh.len() as u32;
        fresh
    }

    /// 接下来该响的，近的在前；`now` 是现在（毫秒）。记下它们，刚响过的也还记着。
    fn ring(&mut self, reminders: &[Reminder], now: f64) -> Vec<Ring> {
        let mut rings: Vec<_> = (reminders.iter())
            .flat_map(|Reminder { id, title, times }| {
                (times.iter()).filter(|at| **at > now).map(move |at| Ring {
                    due: Due {
                        id: id.clone(),
                        at: *at,
                    },
                    title: title.clone(),
                })
            })
            .collect();
        rings.sort_by(|one, other| one.due.at.total_cmp(&other.due.at));
        rings.truncate(RINGS);
        self.rings
            .retain(|due| due.at <= now && due.at > now - REMEMBERED_MS);
        self.rings.extend(rings.iter().map(|ring| ring.due.clone()));
        rings
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: f64 = 3_600_000.0;

    fn news(notices: &[(f64, Option<f64>)]) -> News {
        let notices: Vec<_> = notices
            .iter()
            .map(|(seq, due)| Notice {
                seq: *seq,
                text: format!("第 {seq} 条"),
                due: due.map(|at| Due {
                    id: "水".into(),
                    at,
                }),
            })
            .collect();
        News {
            name: "莉莉丝".into(),
            seq: notices.last().map_or(0.0, |last| last.seq),
            restarted: false,
            notices,
            busy: false,
            arriving: false,
            reminders: Vec::new(),
            next: None,
        }
    }

    fn seqs(notices: &[Notice]) -> Vec<f64> {
        notices.iter().map(|notice| notice.seq).collect()
    }

    #[test]
    fn 几个请求等到同一句时只提醒一次() {
        let mut kept = Kept {
            known: Known {
                seq: 4.0,
                ..Known::default()
            },
            ..Kept::default()
        };
        assert_eq!(seqs(&kept.take(&news(&[(4.0, None), (5.0, None)]))), [5.0]);
        assert_eq!(seqs(&kept.take(&news(&[(5.0, None), (6.0, None)]))), [6.0]);
        assert_eq!((kept.unseen, kept.after()), (2, 6.0));
    }

    #[test]
    fn 不知道看到哪一条了时旧的不当成新的() {
        let mut kept = Kept::default();
        assert!(kept.take(&news(&[(7.0, None), (8.0, None)])).is_empty());
        assert_eq!(seqs(&kept.take(&news(&[(8.0, None), (9.0, None)]))), [9.0]);
        // 头一回说话，还没送到就离开了
        let mut kept = Kept {
            known: Known {
                sending: vec!["一".into()],
                ..Known::default()
            },
            ..Kept::default()
        };
        assert_eq!(seqs(&kept.take(&news(&[(2.0, None)]))), [2.0]);
    }

    #[test]
    fn 重新从头编号以后新的照样提醒_只提醒一次() {
        let known = |seq| Known {
            seq,
            ..Known::default()
        };
        let mut kept = Kept {
            known: known(4000.0),
            ..Kept::default()
        };
        let again = |seqs: &[(f64, Option<f64>)]| News {
            restarted: true,
            ..news(seqs)
        };
        assert_eq!(seqs(&kept.take(&again(&[(3.0, None)]))), [3.0]);
        let both = again(&[(3.0, None), (5.0, None)]);
        assert_eq!(seqs(&kept.take(&both)), [5.0]);
        assert_eq!(kept.after(), 5.0);
        // 换的时候 App 正开着
        let mut kept = Kept {
            known: known(4000.0),
            told: 4002.0,
            ..Kept::default()
        };
        kept.know(known(7.0));
        assert_eq!(seqs(&kept.take(&news(&[(7.0, None), (8.0, None)]))), [8.0]);
    }

    #[test]
    fn 闹钟响过的提醒不再说一遍_没来得及交给闹钟的照样说() {
        let mut kept = Kept {
            told: 0.5,
            ..Kept::default()
        };
        let water = Reminder {
            id: "水".into(),
            title: "喝水".into(),
            times: vec![HOUR, 5.0 * HOUR],
        };
        let rings = kept.ring(&[water], 0.0);
        assert_eq!(rings.len(), 2);
        // 响过一个以后，这条定时被取消了
        assert!(kept.ring(&[], 2.0 * HOUR).is_empty());
        let heard = kept.take(&news(&[(1.0, Some(HOUR)), (2.0, Some(1.5 * HOUR))]));
        assert_eq!(seqs(&heard), [2.0]);
        kept.ring(&[], 30.0 * HOUR);
        assert!(kept.rings.is_empty());
    }

    #[test]
    fn 闹钟太多时留最近的() {
        let times = |from: usize| (0..8).map(|n| ((from + n * 10) as f64) * HOUR).collect();
        let many: Vec<_> = (1..=9)
            .map(|n| Reminder {
                id: n.to_string(),
                title: String::new(),
                times: times(n),
            })
            .collect();
        let rings = Kept::default().ring(&many, 0.0);
        assert_eq!(rings.len(), RINGS);
        assert!(rings.is_sorted_by(|one, other| one.due.at <= other.due.at));
        assert_eq!(rings[0].due.at, HOUR);
    }
}
