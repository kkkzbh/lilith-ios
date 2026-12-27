//! 画面：看它变了多少，把一段里的几个样子拼成一张图交给模型。

use std::error::Error;

use base64::prelude::{BASE64_STANDARD, Engine};
use fast_image_resize::{
    FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
    images::{Image, ImageRef},
};
use jpeg_encoder::{ColorType, Encoder};
use serde::Serialize;

/// 交给模型的图多大；超过这个大小模型也会先缩小。
const WHOLE: (usize, usize) = (1280, 720);
/// 拼在一起时每一格多大。
const CELL: (usize, usize) = (WHOLE.0 / 2, WHOLE.1 / 2);
const QUALITY: u8 = 85;
/// 两帧之间变了这么多才算换了画面，只换一句台词、眨一下眼不算。
pub const NEW_VIEW: f32 = 0.08;
/// 比较变化时缩到这个大小，单个字的笔画仍会留下痕迹。
const SMALL: (usize, usize) = (480, 270);
/// 一个点的亮度变化超过它才算变了，滤掉压缩噪点。
const NOTICED: u8 = 24;

/// 一帧画面，一行接一行的 BGRX。
pub struct Frame {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>,
}

/// 缩放图片，反复用同一块内存。
#[derive(Default)]
pub struct Scaler(Resizer);

impl Scaler {
    /// 把 `frame` 的一块（左、上、宽、高，不给是整张）缩放成给定的大小。
    pub fn scale(
        &mut self,
        frame: &Frame,
        crop: Option<[f64; 4]>,
        (width, height): (usize, usize),
    ) -> Result<Vec<u8>, Box<dyn Error + Send + Sync>> {
        let from = ImageRef::new(
            frame.width as u32,
            frame.height as u32,
            &frame.pixels,
            PixelType::U8x4,
        )?;
        let mut to = Image::new(width as u32, height as u32, PixelType::U8x4);
        let mut options = ResizeOptions::new()
            .resize_alg(ResizeAlg::Convolution(FilterType::Bilinear))
            .use_alpha(false);
        if let Some([left, top, width, height]) = crop {
            options = options.crop(left, top, width, height);
        }
        self.0.resize(&from, &mut to, &options)?;
        Ok(to.into_vec())
    }
}

/// 用来比较变化的小灰度图。
#[derive(Clone)]
pub struct Glimpse(Vec<u8>);

impl Glimpse {
    pub fn of(frame: &Frame, scaler: &mut Scaler) -> Result<Self, Box<dyn Error + Send + Sync>> {
        let small = scaler.scale(frame, None, SMALL)?;
        let gray = small.as_chunks().0.iter().map(|&[blue, green, red, _]| {
            let [blue, green, red] = [blue, green, red].map(u32::from);
            ((blue * 29 + green * 150 + red * 77) >> 8) as u8
        });
        Ok(Self(gray.collect()))
    }

    /// 和另一张比，变了的点占多少。
    pub fn changed(&self, other: &Self) -> f32 {
        let changed = (self.0.iter().zip(&other.0)).filter(|(a, b)| a.abs_diff(**b) > NOTICED);
        changed.count() as f32 / self.0.len() as f32
    }
}

/// 给模型的一张图，按先后拼着 `views` 个样子。
#[derive(Clone, Debug, Serialize)]
pub struct Picture {
    mime: &'static str,
    base64: String,
    pub views: usize,
}

impl Picture {
    /// 只有一帧的一张。
    pub fn of(frame: &Frame, scaler: &mut Scaler) -> Result<Self, Box<dyn Error + Send + Sync>> {
        Self::encode(&fitted(frame, WHOLE, scaler)?, WHOLE, 1)
    }

    fn encode(
        pixels: &[u8],
        (width, height): (usize, usize),
        views: usize,
    ) -> Result<Self, Box<dyn Error + Send + Sync>> {
        let mut jpeg = Vec::new();
        let encoder = Encoder::new(&mut jpeg, QUALITY);
        encoder.encode(pixels, width as u16, height as u16, ColorType::Bgra)?;
        Ok(Self {
            mime: "image/jpeg",
            base64: BASE64_STANDARD.encode(jpeg),
            views,
        })
    }
}

/// 一段里先后有过的样子。每个只留小的一格，一直在动的游戏也占不了多少内存。
#[derive(Default)]
pub struct Views {
    cells: Vec<Vec<u8>>,
    last: Option<Glimpse>,
}

impl Views {
    /// 又看了一眼：画面换过就多一格，没换过就把最后一格换成现在的，文字已经显示完整。
    pub fn add(
        &mut self,
        frame: &Frame,
        small: &Glimpse,
        scaler: &mut Scaler,
    ) -> Result<(), Box<dyn Error + Send + Sync>> {
        let cell = fitted(frame, CELL, scaler)?;
        let new = (self.last.as_ref()).is_none_or(|last| last.changed(small) >= NEW_VIEW);
        match self.cells.last_mut().filter(|_| !new) {
            Some(last) => *last = cell,
            None => self.cells.push(cell),
        }
        self.last = Some(small.clone());
        Ok(())
    }

    /// 拼成一张：没换过就是最后一帧，换过就把最多四个样子按先后拼成两行两列。拼完从头开始。
    pub fn take(
        &mut self,
        last: &Frame,
        scaler: &mut Scaler,
    ) -> Result<Option<Picture>, Box<dyn Error + Send + Sync>> {
        let Self { mut cells, .. } = std::mem::take(self);
        let count = cells.len();
        if count <= 1 {
            return (count == 1).then(|| Picture::of(last, scaler)).transpose();
        }
        if count > 4 {
            let chosen = [0, 1, 2, 3].map(|index| (index * (count - 1) + 1) / 3);
            cells = chosen.map(|index| std::mem::take(&mut cells[index])).into();
        }
        let size = (WHOLE.0, if cells.len() == 2 { CELL.1 } else { WHOLE.1 });
        let mut whole = vec![0; size.0 * size.1 * 4];
        for (index, cell) in cells.iter().enumerate() {
            place(
                cell,
                CELL,
                &mut whole,
                size.0,
                [index % 2 * CELL.0, index / 2 * CELL.1],
            );
        }
        Picture::encode(&whole, size, cells.len()).map(Some)
    }
}

/// 按比例缩进给定的大小，空出的边留黑。
fn fitted(
    frame: &Frame,
    (width, height): (usize, usize),
    scaler: &mut Scaler,
) -> Result<Vec<u8>, Box<dyn Error + Send + Sync>> {
    let scale = (width as f64 / frame.width as f64).min(height as f64 / frame.height as f64);
    let inner =
        [frame.width, frame.height].map(|side| ((side as f64 * scale).round() as usize).max(1));
    let small = scaler.scale(frame, None, (inner[0], inner[1]))?;
    if inner == [width, height] {
        return Ok(small);
    }
    let mut canvas = vec![0; width * height * 4];
    let corner = [(width - inner[0]) / 2, (height - inner[1]) / 2];
    place(&small, (inner[0], inner[1]), &mut canvas, width, corner);
    Ok(canvas)
}

fn place(
    part: &[u8],
    (width, height): (usize, usize),
    whole: &mut [u8],
    whole_width: usize,
    [left, top]: [usize; 2],
) {
    for row in 0..height {
        let at = ((top + row) * whole_width + left) * 4;
        whole[at..at + width * 4].copy_from_slice(&part[row * width * 4..][..width * 4]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plain(color: u8) -> Frame {
        let (width, height) = (320, 180);
        Frame {
            width,
            height,
            pixels: vec![color; width * height * 4],
        }
    }

    /// 依次看这些颜色的画面，最后的图里有几个样子。
    fn views(colors: &[u8]) -> usize {
        let (mut views, mut scaler) = (Views::default(), Scaler::default());
        for &color in colors {
            let frame = plain(color);
            let small = Glimpse::of(&frame, &mut scaler).unwrap();
            views.add(&frame, &small, &mut scaler).unwrap();
        }
        let last = plain(*colors.last().unwrap());
        views.take(&last, &mut scaler).unwrap().unwrap().views
    }

    #[test]
    fn a_picture_shows_each_look_the_scene_had_and_at_most_four() {
        assert_eq!(views(&[10, 10, 12]), 1);
        assert_eq!(views(&[10, 10, 200]), 2);
        assert_eq!(views(&[0, 200, 0, 200, 0, 200, 0]), 4);
    }

    #[test]
    fn nothing_seen_makes_no_picture() {
        let mut views = Views::default();
        let picture = views.take(&plain(0), &mut Scaler::default()).unwrap();
        assert!(picture.is_none());
    }
}
