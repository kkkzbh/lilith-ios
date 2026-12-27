//! 相机画面怎么贴进取景框：立着、不变形、铺满，多出来的裁掉。

/// `TextureView` 默认把画面拉伸到铺满整个框，而且只在设备按出厂方向放着时是正的。返回要再套上的变换，按
/// `android.graphics.Matrix.setValues` 的顺序。
///
/// - `frame`：取景框的宽和高；
/// - `picture`：相机给的画面的宽和高，没转过；
/// - `sensor`：相机装歪了多少度；
/// - `turned`：屏幕从出厂方向转了几个 90 度，即 `Display.getRotation()`。
pub fn fit(frame: [f32; 2], picture: [f32; 2], sensor: i32, turned: i32) -> [f32; 9] {
    let swapped = |[width, height]: [f32; 2], swap: bool| {
        if swap {
            [height, width]
        } else {
            [width, height]
        }
    };
    let upright = swapped(picture, sensor.rem_euclid(180) == 90);
    let shown = swapped(upright, turned.rem_euclid(2) == 1);
    let cover = (frame[0] / shown[0]).max(frame[1] / shown[1]);
    // 先还原成本来的比例，再转回来
    let [wide, tall] = [upright[0] / frame[0] * cover, upright[1] / frame[1] * cover];
    let (sin, cos) =
        [(0.0, 1.0), (-1.0, 0.0), (0.0, -1.0), (1.0, 0.0)][turned.rem_euclid(4) as usize];
    let (a, b, c, d) = (cos * wide, -sin * tall, sin * wide, cos * tall);
    let [x, y] = [frame[0] / 2.0, frame[1] / 2.0];
    // 绕着框的中间
    #[rustfmt::skip]
    let matrix = [
        a, b, x - a * x - b * y,
        c, d, y - c * x - d * y,
        0.0, 0.0, 1.0,
    ];
    matrix
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(m: [f32; 9], [x, y]: [f32; 2]) -> [f32; 2] {
        [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]]
    }

    /// 画面四个角落在哪，和竖着放时正上方那条边的中点落在哪。
    fn corners(
        frame: [f32; 2],
        picture: [f32; 2],
        sensor: i32,
        turned: i32,
    ) -> ([f32; 4], [f32; 2]) {
        let matrix = fit(frame, picture, sensor, turned);
        let [width, height] = frame;
        let all =
            [[0.0, 0.0], [width, 0.0], [0.0, height], [width, height]].map(|at| place(matrix, at));
        let of = |axis: usize, pick: fn(f32, f32) -> f32| {
            all.iter().map(|at| at[axis]).reduce(pick).unwrap()
        };
        (
            [
                of(0, f32::min),
                of(1, f32::min),
                of(0, f32::max),
                of(1, f32::max),
            ],
            place(matrix, [width / 2.0, 0.0]),
        )
    }

    fn near(got: &[f32], wanted: &[f32]) {
        for (got, wanted) in got.iter().zip(wanted) {
            assert!((got - wanted).abs() < 0.01, "{got} != {wanted}");
        }
    }

    #[test]
    fn a_phone_held_upright_crops_the_long_side() {
        let (bounds, top) = corners([300.0, 300.0], [1280.0, 960.0], 90, 0);
        near(&bounds, &[0.0, -50.0, 300.0, 350.0]);
        near(&top, &[150.0, -50.0]);
    }

    #[test]
    fn turning_the_screen_turns_the_picture_back() {
        // 往左放倒：原来的上边到了屏幕左边，画面也要转过去
        let (bounds, top) = corners([300.0, 300.0], [1280.0, 960.0], 90, 1);
        near(&bounds, &[-50.0, 0.0, 350.0, 300.0]);
        near(&top, &[-50.0, 150.0]);
        let (_, top) = corners([300.0, 300.0], [1280.0, 960.0], 90, 3);
        near(&top, &[350.0, 150.0]);
        let (_, top) = corners([300.0, 300.0], [1280.0, 960.0], 90, 2);
        near(&top, &[150.0, 350.0]);
    }

    #[test]
    fn a_tablet_made_to_lie_flat_keeps_its_picture() {
        // 平板的相机照着横放装，横着用时什么都不用转
        let (bounds, top) = corners([400.0, 300.0], [1280.0, 960.0], 0, 0);
        near(&bounds, &[0.0, 0.0, 400.0, 300.0]);
        near(&top, &[200.0, 0.0]);
        // 竖过来拿，框是方的
        let (bounds, _) = corners([300.0, 300.0], [1280.0, 960.0], 0, 1);
        near(&bounds, &[0.0, -50.0, 300.0, 350.0]);
    }
}
