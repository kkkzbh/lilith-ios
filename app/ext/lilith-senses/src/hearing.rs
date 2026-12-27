//! 听声音：配音是不是刚停下，有没有突然的巨响。
//!
//! 响度都和最近一阵子比，不看绝对大小；对方调了游戏的音量，或者她说话时把游戏压低，都先把滑块的影响扣掉，免得误以为安静了
//! 或者突然很响。

use std::collections::VecDeque;

pub const RATE: u32 = 16_000;
/// 按这么长一小块算响度（秒）；字和字之间的停顿比它短，不会算成安静。
const BLOCK: f64 = 0.1;
/// 和最近这么久比（秒）。
const WINDOW: f64 = 20.0;
/// 听到的不到这么多块时还说不出什么算安静、什么算响。
const ENOUGH: usize = 50;
const SILENCE_DB: f64 = -60.0;
/// 有人说话的时候时响时静，响的和静的差得出这么多分贝；差不出的是一直放着的音乐，听不出有没有人在说。
const VOICED_SPREAD_DB: f64 = 8.0;
/// 比有人说话时低这么多分贝，持续这么多块，算这一句念完了。
const QUIET_DROP_DB: f64 = 10.0;
const QUIET_BLOCKS: usize = 3;
/// 比最近最响的时候还响这么多分贝算巨响；和最响的比，角色开口说话才不会每次都算。
const BURST_RISE_DB: f64 = 8.0;
/// 音量刚变过时，录到的声音和 `gain` 对不上，跳过这么久（秒）。
const SETTLING: f64 = 0.6;

/// 一小块采样的响度（分贝，满幅为 0）。
fn loudness(samples: &[i16]) -> f64 {
    let power: f64 = (samples.iter())
        .map(|&sample| (f64::from(sample) / 32_768.0).powi(2))
        .sum();
    let level = (power / samples.len() as f64).sqrt();
    (20.0 * (level + 1e-9).log10()).max(SILENCE_DB)
}

/// 依次收下游戏的声音。
#[derive(Default)]
pub struct Hearing {
    levels: VecDeque<(f64, f64)>,
    rest: Vec<i16>,
    /// 最近一次的 `gain`；还没听过时外层为 `None`。
    gain: Option<Option<f64>>,
    trust_from: f64,
    heard_at: Option<f64>,
}

impl Hearing {
    /// 听一段到 `now` 为止的声音，返回刚刚有没有突然的巨响。`gain` 是音量滑块和压低把声音改了多少分贝，静音时为 `None`。
    pub fn add(&mut self, now: f64, samples: &[i16], gain: Option<f64>) -> bool {
        if self.gain != Some(gain) {
            self.gain = Some(gain);
            self.trust_from = now + SETTLING;
        }
        let Some(gain) = gain.filter(|_| now >= self.trust_from) else {
            self.rest.clear();
            return false;
        };
        self.rest.extend_from_slice(samples);
        let size = (f64::from(RATE) * BLOCK) as usize;
        let count = self.rest.len() / size;
        let whole: Vec<i16> = self.rest.drain(..count * size).collect();
        let mut burst = false;
        for (index, block) in whole.chunks_exact(size).enumerate() {
            let at = now - (count - 1 - index) as f64 * BLOCK;
            burst |= self.follow(at, loudness(block) - gain);
        }
        burst
    }

    /// 现在是不是没人在说话；听不出来时为 `None`：静音了、没有声音，或者只有一直放着的音乐。
    pub fn quiet(&self, now: f64) -> Option<bool> {
        self.gain.flatten()?;
        if now - self.heard_at? > 1.0 || self.levels.len() < ENOUGH {
            return None;
        }
        let sorted = self.sorted();
        let (low, high) = (percentile(&sorted, 0.15), percentile(&sorted, 0.85));
        if high - low < VOICED_SPREAD_DB {
            return None;
        }
        let mut latest = self.levels.iter().rev().take(QUIET_BLOCKS);
        Some(latest.all(|&(_, level)| level <= high - QUIET_DROP_DB))
    }

    fn sorted(&self) -> Vec<f64> {
        let mut levels: Vec<_> = self.levels.iter().map(|&(_, level)| level).collect();
        levels.sort_by(f64::total_cmp);
        levels
    }

    fn follow(&mut self, at: f64, level: f64) -> bool {
        let burst = self.levels.len() >= ENOUGH
            && level >= percentile(&self.sorted(), 0.98) + BURST_RISE_DB;
        self.heard_at = Some(at);
        self.levels.push_back((at, level));
        while self
            .levels
            .front()
            .is_some_and(|&(time, _)| time < at - WINDOW)
        {
            self.levels.pop_front();
        }
        burst
    }
}

/// 从小到大排好的数里，占前 `part` 的那一个，落在两个之间时按远近取。
fn percentile(sorted: &[f64], part: f64) -> f64 {
    let at = part * (sorted.len() - 1) as f64;
    let (below, above) = (sorted[at.floor() as usize], sorted[at.ceil() as usize]);
    below + (above - below) * at.fract()
}

#[cfg(test)]
mod tests {
    use super::*;

    const STEP: f64 = 0.2;
    const SPEECH: [f64; 4] = [0.2, 0.2, 0.2, 0.01];

    fn tone(level: f64) -> Vec<i16> {
        let loud = (level * 32_767.0) as i16;
        (0..(f64::from(RATE) * STEP) as usize)
            .map(|index| if index % 2 == 0 { -loud } else { loud })
            .collect()
    }

    /// 每 0.2 秒一块，返回每一刻安不安静，和哪几刻有巨响。
    fn play(
        levels: &[f64],
        gain: impl Fn(usize) -> Option<f64>,
    ) -> (Vec<Option<bool>>, Vec<usize>) {
        let mut hearing = Hearing::default();
        let (mut quiet, mut bursts) = (Vec::new(), Vec::new());
        for (index, level) in levels.iter().enumerate() {
            let now = index as f64 * STEP;
            let heard = gain(index).map_or(0.0, |gain| level * 10_f64.powf(gain / 20.0));
            if hearing.add(now, &tone(heard), gain(index)) {
                bursts.push(index);
            }
            quiet.push(hearing.quiet(now));
        }
        (quiet, bursts)
    }

    const PLAIN: fn(usize) -> Option<f64> = |_| Some(0.0);

    #[test]
    fn it_is_quiet_only_while_nobody_speaks() {
        let levels = [SPEECH.repeat(15), vec![0.2; 5], vec![0.01; 5]].concat();
        let (quiet, _) = play(&levels, PLAIN);
        assert_eq!(quiet[63], Some(false));
        assert_eq!(*quiet.last().unwrap(), Some(true));
    }

    #[test]
    fn constant_music_tells_nothing() {
        let (quiet, _) = play(&[0.1; 60], PLAIN);
        assert_eq!(*quiet.last().unwrap(), None);
    }

    #[test]
    fn a_sudden_loud_sound_is_a_burst_and_ordinary_speech_is_not() {
        let levels = [[0.02, 0.05].repeat(30), vec![0.6], vec![0.05; 5]].concat();
        assert_eq!(play(&levels, PLAIN).1, [60]);
    }

    #[test]
    fn a_volume_turned_down_is_neither_quiet_nor_loud_when_it_returns() {
        let levels = [SPEECH.repeat(15), vec![0.2; 30]].concat();
        let gain = |index| {
            Some(if (60..75).contains(&index) {
                -18.0
            } else {
                0.0
            })
        };
        let (quiet, bursts) = play(&levels, gain);
        assert!(!quiet[60..].contains(&Some(true)));
        assert!(bursts.is_empty());
    }

    #[test]
    fn a_muted_game_tells_nothing() {
        let (quiet, _) = play(&SPEECH.repeat(20), |index| (index < 60).then_some(0.0));
        assert_eq!(*quiet.last().unwrap(), None);
    }
}
