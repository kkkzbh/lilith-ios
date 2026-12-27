//! 从一张灰度画面里认二维码。

use rqrr::PreparedImage;

/// 边长为 `side` 的正方形画面里认得出的二维码内容；`pixels` 一个字节一个点，从上往下一行行排。
///
/// 先看缩小一半的：噪点和虚边被抹平，大多数这样就认得出，也快；认不出再看原样的，离得远的码要靠它。
pub fn read(side: usize, pixels: &[u8]) -> Vec<String> {
    let found = look(side / 2, &halved(side, pixels));
    if found.is_empty() {
        look(side, pixels)
    } else {
        found
    }
}

fn look(side: usize, pixels: &[u8]) -> Vec<String> {
    let mut picture =
        PreparedImage::prepare_from_greyscale(side, side, |x, y| pixels[y * side + x]);
    let codes = picture.detect_grids();
    codes
        .iter()
        .filter_map(|code| code.decode().ok())
        .map(|(_, text)| text)
        .collect()
}

/// 每两行两列合成一个点。
fn halved(side: usize, pixels: &[u8]) -> Vec<u8> {
    let half = side / 2;
    let mut small = Vec::with_capacity(half * half);
    for pair in pixels.chunks_exact(side * 2).take(half) {
        let (upper, lower) = pair.split_at(side);
        let (upper, lower) = (upper.as_chunks::<2>().0, lower.as_chunks::<2>().0);
        let columns = upper.iter().zip(lower).take(half);
        small.extend(columns.map(|(above, below)| {
            let sum: u32 = above
                .iter()
                .chain(below)
                .map(|&point| u32::from(point))
                .sum();
            (sum / 4) as u8
        }));
    }
    small
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 内容是 [`TEXT`] 的二维码，`#` 是黑的。
    const CODE: &str = include_str!("code.txt");
    const TEXT: &str = "https://bot.example.com/devices/pair#code=K7QF-2M9X-RT4C";
    const SIDE: usize = 960;

    /// 相机拍到的样子：斜着放、有一点近大远小、边缘发虚、光线不匀还有噪点。`across` 是码连同白边有多宽。
    fn photo(turned: f32, across: f32) -> Vec<u8> {
        let rows: Vec<&[u8]> = CODE.lines().map(str::as_bytes).collect();
        let size = rows.len() as f32;
        let cell = across / size;
        let (sin, cos) = turned.to_radians().sin_cos();
        let ink = |x: f32, y: f32| -> f32 {
            let (x, y) = (x - SIDE as f32 / 2.0, y - SIDE as f32 / 2.0);
            let far = 1.0 + y / SIDE as f32 * 0.15;
            let (x, y) = (x * far, y * far);
            let at = |along: f32| (along / cell + size / 2.0).floor();
            let (column, row) = (at(x * cos + y * sin), at(y * cos - x * sin));
            let inside = (0.0..size).contains(&column) && (0.0..size).contains(&row);
            if inside && rows[row as usize][column as usize] == b'#' {
                40.0
            } else {
                205.0
            }
        };
        let mut noise = 7_u32;
        let mut pixels = Vec::with_capacity(SIDE * SIDE);
        for y in 0..SIDE {
            for x in 0..SIDE {
                let (x, y) = (x as f32, y as f32);
                let soft: f32 = [(-0.8, -0.8), (0.8, -0.8), (-0.8, 0.8), (0.8, 0.8)]
                    .iter()
                    .map(|(right, down)| ink(x + right, y + down))
                    .sum::<f32>()
                    / 4.0;
                noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let grain = (noise >> 28) as f32 - 7.5;
                let light = 0.65 + 0.35 * x / SIDE as f32;
                pixels.push((soft * light + grain).clamp(0.0, 255.0) as u8);
            }
        }
        pixels
    }

    #[test]
    fn a_code_is_read_however_it_lies() {
        for turned in [0.0, 12.0, 45.0, 90.0, 200.0] {
            for across in [320.0, 520.0, 640.0] {
                assert_eq!(
                    read(SIDE, &photo(turned, across)),
                    [TEXT],
                    "{turned}° {across}"
                );
            }
        }
    }

    /// 离得远，格子小，只有看原样的才认得出。
    #[test]
    fn a_small_code_is_read_at_full_size() {
        let far = photo(0.0, 200.0);
        assert!(look(SIDE / 2, &halved(SIDE, &far)).is_empty());
        assert_eq!(read(SIDE, &far), [TEXT]);
    }

    #[test]
    fn a_picture_without_a_code_reads_nothing() {
        assert!(read(SIDE, &vec![128; SIDE * SIDE]).is_empty());
    }
}
