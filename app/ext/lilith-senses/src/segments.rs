//! 切段：按时间和内容，把连续的游戏过程切成一段段交给模型。
//!
//! 段的长短由时间和内容决定，和画面变了多少无关，所以一直在动的 3D 游戏不会多花钱。正常在一句台词刚显示完时切：这时
//! 画面、台词都是新的，配音往往还在念，看完正好接在它后面说。突然的巨响和对方开口会提前切，让反应来得及。

use serde::Serialize;

use crate::text::Told;

/// 一段最多多少秒；到了这个长度，一直没有新台词也切。
const LONGEST: f64 = 20.0;
/// 到了这个长度，一句台词刚显示完就切。
const LINE_AFTER: f64 = 10.0;
/// 突然的巨响也要凑够最短长度，并再等一会儿把后果包进来，模型才看得出前因后果。
const SHORTEST: f64 = 3.0;
const BURST_TAIL: f64 = 1.5;

/// 为什么在这里切。
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    /// 一句台词刚显示完。
    Line,
    /// 突然一声巨响。
    Burst,
    /// 对方开口了，要看现在的画面。
    Asked,
    /// 到了最长时间。
    Length,
    /// 游戏结束。
    End,
}

/// 一段游戏过程。
#[derive(Debug)]
pub struct Segment {
    pub index: u32,
    pub start: f64,
    pub end: f64,
    pub reason: Reason,
    pub texts: Vec<Told>,
}

/// 收下台词和巨响，在合适的地方切。
#[derive(Default)]
pub struct Segmenter {
    index: u32,
    start: f64,
    texts: Vec<Told>,
    fresh_line: bool,
    burst_at: Option<f64>,
}

impl Segmenter {
    /// 收下刚显示完的话。
    pub fn told(&mut self, texts: Vec<Told>) {
        self.fresh_line |= !texts.is_empty();
        self.texts.extend(texts);
    }

    /// 刚刚有突然的巨响。
    pub fn burst(&mut self, now: f64) {
        self.burst_at.get_or_insert(now);
    }

    /// 现在该切就切。
    pub fn cut(&mut self, now: f64) -> Option<Segment> {
        let length = now - self.start;
        let fresh_line = std::mem::take(&mut self.fresh_line);
        if length < SHORTEST {
            return None;
        }
        let reason = if self.burst_at.is_some_and(|at| now - at >= BURST_TAIL) {
            Reason::Burst
        } else if fresh_line && length >= LINE_AFTER {
            Reason::Line
        } else if length >= LONGEST {
            Reason::Length
        } else {
            return None;
        };
        Some(self.cut_for(now, reason))
    }

    /// 不管长短，马上切。
    pub fn cut_for(&mut self, now: f64, reason: Reason) -> Segment {
        self.burst_at = None;
        let mut texts = std::mem::take(&mut self.texts);
        texts.sort_by(|a, b| a.at.total_cmp(&b.at).then(a.top.total_cmp(&b.top)));
        let segment = Segment {
            index: self.index,
            start: self.start,
            end: now,
            reason,
            texts,
        };
        self.index += 1;
        self.start = now;
        segment
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STEP: f64 = 0.2;

    /// 每 0.2 秒看一次，在指定的时间出现台词和巨响，返回切出的段。
    fn play(seconds: f64, lines: &[f64], burst: Option<f64>) -> Vec<Segment> {
        let mut segmenter = Segmenter::default();
        let near = |now: f64, at: f64| (now - at).abs() < STEP / 2.0;
        (0..(seconds / STEP) as u32)
            .filter_map(|index| {
                let now = f64::from(index) * STEP;
                if lines.iter().any(|&at| near(now, at)) {
                    segmenter.told(vec![Told {
                        at: now,
                        text: "一句".into(),
                        top: 0.8,
                    }]);
                }
                if burst.is_some_and(|at| near(now, at)) {
                    segmenter.burst(now);
                }
                segmenter.cut(now)
            })
            .collect()
    }

    #[test]
    fn steady_action_is_cut_by_time() {
        let segments = play(42.0, &[], None);
        let reasons: Vec<_> = segments.iter().map(|one| one.reason).collect();
        assert_eq!(reasons, [Reason::Length, Reason::Length]);
    }

    #[test]
    fn a_segment_ends_where_a_line_has_just_appeared_in_full() {
        let segments = play(16.0, &[3.0, 8.0, 12.0, 14.0], None);
        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0].reason, Reason::Line);
        assert!((segments[0].end - 12.0).abs() < 0.01);
        assert_eq!(segments[0].texts.len(), 3);
    }

    #[test]
    fn a_burst_cuts_early_and_takes_in_what_follows() {
        let segments = play(8.0, &[], Some(4.0));
        assert_eq!(segments[0].reason, Reason::Burst);
        assert!((segments[0].end - 5.6).abs() <= STEP);
    }
}
