//! 从画面里读文字，全在这台电脑上：一个模型找出一行行字在哪里，另一个逐行认出写的是什么（PP-OCRv6）。

use std::{error::Error, path::Path, sync::Arc};

use rten::{Model, RunOptions, ThreadPool};
use rten_tensor::{NdTensor, prelude::*};

use crate::{
    picture::{Frame, Glimpse, Scaler},
    text::{Line, Place},
};

/// 找字的时候画面短的一边缩到大约这么多点。大过它认得一样准，时间却成倍地花。
const SEARCHED: f64 = 736.0;
/// 找字的模型要边长是它的倍数。
const STRIDE: usize = 32;
/// 认字的模型看的一行有这么高。
const TALL: usize = 48;
/// 一个点是字的可能超过 `INK` 才算墨迹，一整块平均超过 `SURE` 才算一行字。
const INK: f32 = 0.3;
const SURE: f32 = 0.5;
/// 模型画出的墨迹比字瘦，向外放宽多少才包住整个字：面积除以周长，再乘它。
const LOOSEN: f32 = 1.6;
/// 比这还矮的不是字。
const LOWEST: usize = 3;
/// 把握不到一半的不要。
const LEAST: f32 = 0.5;
/// 用几个线程。两个和四个差不多快，给游戏多留些核心。
const THREADS: usize = 2;

/// 见本模块说明。
pub struct Reader {
    find: Model,
    read: Model,
    /// 模型认的每一种字，第一个是“这里没有字”。
    letters: Vec<String>,
    threads: Arc<ThreadPool>,
    scaler: Scaler,
}

/// 一行字在缩小的画面里占的一块。
struct Spot {
    left: usize,
    top: usize,
    right: usize,
    bottom: usize,
}

impl Spot {
    /// 从 `from` 这么大的图换到 `to` 这么大的图上，往外取整：算成小数，贴着边的会多出一丝，就裁不了。
    fn scaled(&self, from: (usize, usize), to: (usize, usize)) -> Self {
        Self {
            left: self.left * to.0 / from.0,
            top: self.top * to.1 / from.1,
            right: (self.right * to.0).div_ceil(from.0),
            bottom: (self.bottom * to.1).div_ceil(from.1),
        }
    }
}

impl Reader {
    /// 载入 `models` 目录里的两个模型。
    pub fn open(models: &Path) -> Result<Self, Box<dyn Error + Send + Sync>> {
        let load = |name: &str| {
            let path = models.join(name);
            Model::load_file(&path).map_err(|error| format!("{}：{error}", path.display()))
        };
        let (find, read) = (load("find.onnx")?, load("read.onnx")?);
        let known = read
            .metadata()
            .get("character")
            .ok_or("认字的模型里没有字表")?;
        let letters = std::iter::once("").chain(known.lines()).chain([" "]);
        Ok(Self {
            letters: letters.map(str::to_owned).collect(),
            find,
            read,
            threads: Arc::new(ThreadPool::with_num_threads(THREADS)),
            scaler: Scaler::default(),
        })
    }

    /// 认出一帧里的全部文字行。
    pub fn read(&mut self, frame: &Frame) -> Result<Vec<Line>, Box<dyn Error + Send + Sync>> {
        let scale = SEARCHED / frame.width.min(frame.height) as f64;
        let [width, height] = [frame.width, frame.height].map(|side| {
            let steps = (side as f64 * scale / STRIDE as f64).round() as usize;
            steps.max(1) * STRIDE
        });
        let input = self.input(frame, None, (width, height))?;
        let ink: NdTensor<f32, 4> = (self.find)
            .run_one(input.view().into(), Some(self.options()))?
            .try_into()?;
        let ink = ink.data().ok_or("墨迹不是连着存的")?;
        let mut lines = Vec::new();
        for spot in spots(ink, width, height) {
            let Spot {
                left,
                top,
                right,
                bottom,
            } = spot.scaled((width, height), (frame.width, frame.height));
            let (wide, tall) = (right - left, bottom - top);
            let crop = [left, top, wide, tall].map(|side| side as f64);
            let steps = (wide * TALL).div_ceil(tall).max(16);
            let input = self.input(frame, Some(crop), (steps, TALL))?;
            let odds: NdTensor<f32, 3> = (self.read)
                .run_one(input.view().into(), Some(self.options()))?
                .try_into()?;
            let (text, score) = self.spell(&odds);
            if score >= LEAST {
                lines.push(Line {
                    text: text.trim().to_owned(),
                    score,
                    place: Place {
                        left: left as f32 / frame.width as f32,
                        top: top as f32 / frame.height as f32,
                        right: right as f32 / frame.width as f32,
                        bottom: bottom as f32 / frame.height as f32,
                    },
                });
            }
        }
        Ok(lines)
    }

    fn options(&self) -> RunOptions {
        RunOptions::default().with_thread_pool(Some(self.threads.clone()))
    }

    /// 缩放成模型要的大小，每个颜色单独一层，从 -1 到 1。
    fn input(
        &mut self,
        frame: &Frame,
        crop: Option<[f64; 4]>,
        (width, height): (usize, usize),
    ) -> Result<NdTensor<f32, 4>, Box<dyn Error + Send + Sync>> {
        let scaled = self.scaler.scale(frame, crop, (width, height))?;
        let mut data = Vec::with_capacity(width * height * 3);
        for color in 0..3 {
            let (points, _) = scaled.as_chunks::<4>();
            data.extend(
                points
                    .iter()
                    .map(|point| f32::from(point[color]) / 127.5 - 1.0),
            );
        }
        Ok(NdTensor::from_data([1, 3, height, width], data))
    }

    /// 从左到右每一步最像哪个字；连着的几步是同一个，只算一次。把握是各个字的平均。
    fn spell(&self, odds: &NdTensor<f32, 3>) -> (String, f32) {
        let kinds = odds.size(2);
        let steps = odds.data().unwrap_or_default().chunks_exact(kinds);
        let (mut text, mut sum, mut count, mut last) = (String::new(), 0.0, 0, 0);
        for step in steps {
            let (kind, odd) = (step.iter().copied().enumerate())
                .max_by(|(_, a), (_, b)| a.total_cmp(b))
                .expect("至少认得一种字");
            if kind != 0 && kind != last {
                text += &self.letters[kind];
                sum += odd;
                count += 1;
            }
            last = kind;
        }
        (text, if count > 0 { sum / count as f32 } else { 0.0 })
    }
}

/// 把连着的墨迹收成一块块，每块是一行字。
fn spots(ink: &[f32], width: usize, height: usize) -> Vec<Spot> {
    // 往右下各涨一点，断开的笔画才连得上
    let mut wet = vec![false; width * height];
    for (index, _) in ink.iter().enumerate().filter(|(_, ink)| **ink > INK) {
        let (x, y) = (index % width, index / width);
        for y in y..(y + 2).min(height) {
            for x in x..(x + 2).min(width) {
                wet[y * width + x] = true;
            }
        }
    }
    let (mut spots, mut waiting) = (Vec::new(), Vec::new());
    for start in 0..wet.len() {
        if !std::mem::take(&mut wet[start]) {
            continue;
        }
        let (x, y) = (start % width, start / width);
        let mut spot = Spot {
            left: x,
            top: y,
            right: x,
            bottom: y,
        };
        waiting.push((x, y));
        while let Some((x, y)) = waiting.pop() {
            spot.left = spot.left.min(x);
            spot.right = spot.right.max(x);
            spot.top = spot.top.min(y);
            spot.bottom = spot.bottom.max(y);
            for y in y.saturating_sub(1)..(y + 2).min(height) {
                for x in x.saturating_sub(1)..(x + 2).min(width) {
                    if std::mem::take(&mut wet[y * width + x]) {
                        waiting.push((x, y));
                    }
                }
            }
        }
        spots.extend(loosened(spot, ink, width, height));
    }
    spots
}

/// 太小的、模型自己也没把握的不要；留下的向外放宽到包住整个字。
fn loosened(spot: Spot, ink: &[f32], width: usize, height: usize) -> Option<Spot> {
    let (wide, tall) = (spot.right - spot.left, spot.bottom - spot.top);
    if wide.min(tall) < LOWEST {
        return None;
    }
    let rows =
        (spot.top..=spot.bottom).map(|y| &ink[y * width + spot.left..=y * width + spot.right]);
    let sum: f32 = rows.flatten().sum();
    if sum / ((wide + 1) * (tall + 1)) as f32 <= SURE {
        return None;
    }
    let more = (wide * tall) as f32 * LOOSEN / (2 * (wide + tall)) as f32;
    let more = more.round() as usize;
    Some(Spot {
        left: spot.left.saturating_sub(more),
        top: spot.top.saturating_sub(more),
        right: (spot.right + more).min(width),
        bottom: (spot.bottom + more).min(height),
    })
}

/// 两次认字之间至少隔这么久（秒）；3D 游戏画面一直在变，也不会超过这个频率。
const APART: f64 = 0.5;
/// 变了这么多就重新认；一行短台词约占万分之几。
const CHANGED: f32 = 0.0003;

/// 判断这一帧要不要认：和上次认时不同，并且隔够了时间。画面停下来之后还会再认一次，台词的最后几个字和“稳定了”的确认都靠
/// 这一次。
#[derive(Default)]
pub struct Gate {
    last: Option<(f64, Glimpse)>,
    confirm: bool,
}

impl Gate {
    pub fn wants(&mut self, now: f64, small: &Glimpse) -> bool {
        let changed = match &self.last {
            Some((at, _)) if now - at < APART => return false,
            Some((_, last)) => last.changed(small) >= CHANGED,
            None => true,
        };
        if !changed && !self.confirm {
            return false;
        }
        self.confirm = changed;
        self.last = Some((now, small.clone()));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn colored(color: u8) -> Glimpse {
        let frame = Frame {
            width: 64,
            height: 36,
            pixels: vec![color; 64 * 36 * 4],
        };
        Glimpse::of(&frame, &mut Scaler::default()).unwrap()
    }

    #[test]
    fn a_still_picture_is_read_once_more_and_then_left_alone() {
        let mut gate = Gate::default();
        let (dark, light) = (colored(0), colored(200));
        let asked = [
            (0.0, &dark),
            (0.2, &light),
            (0.6, &light),
            (1.2, &light),
            (1.8, &light),
        ];
        let wanted = asked.map(|(now, small)| gate.wants(now, small));
        assert_eq!(wanted, [true, false, true, true, false]);
    }

    #[test]
    fn a_line_at_the_edge_can_be_cut_out() {
        let (width, height) = (640, 480);
        let frame = Frame {
            width,
            height,
            pixels: vec![0; width * height * 4],
        };
        let searched = (992, 736);
        for left in 0..searched.0 {
            let spot = Spot {
                left,
                top: 700,
                right: searched.0,
                bottom: searched.1,
            };
            let spot = spot.scaled(searched, (width, height));
            assert_eq!((spot.right, spot.bottom), (width, height));
            let crop = [spot.left, spot.top, width - spot.left, height - spot.top];
            let cut = Scaler::default().scale(&frame, Some(crop.map(|side| side as f64)), (16, 48));
            assert!(cut.is_ok());
        }
    }

    #[test]
    fn ink_that_touches_is_one_line_and_faint_ink_is_none() {
        let (width, height) = (100, 40);
        let mut ink = vec![0.0; width * height];
        let mut fill = |left: usize, top: usize, right: usize, bottom: usize, odds: f32| {
            for y in top..bottom {
                ink[y * width + left..y * width + right].fill(odds);
            }
        };
        fill(10, 10, 40, 16, 0.9);
        // 只隔一点，是同一行
        fill(41, 10, 60, 16, 0.9);
        fill(10, 30, 60, 36, 0.4);
        let spots = spots(&ink, width, height);
        assert_eq!(spots.len(), 1);
        assert!(spots[0].left < 10 && spots[0].right > 60);
        assert!(spots[0].top < 10 && spots[0].bottom > 16);
    }
}
