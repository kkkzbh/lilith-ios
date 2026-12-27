//! 拎着她走时头发和衣服的飘动：会飘的骨骼各是一根弹簧，跟不上身体就落在后面，再慢慢晃回来。平时的动作里飘动已经
//! 算好了，只有拎着时怎么走事先不知道，才在这里当场算。

use std::f32::consts::{PI, TAU};

use super::data::{Carried, Spring};

/// 素材里弹簧的软硬按这么长一步（秒）写。
const STEP: f32 = 1.0 / 60.0;
/// 一秒最多落下多远（骨骼坐标）。
const FASTEST: f32 = 5000.0;
/// 全身的弹簧转得比这慢（每秒弧度）就算停稳了。
const STILL: f32 = 0.05;

/// 一根骨骼在哪里：`[横轴 x, 纵轴 x, 横轴 y, 纵轴 y, x, y]`。
type Bone = [f32; 6];

/// 一根弹簧现在的样子：挪开、转开了多少，动得多快，和骨骼上一次在哪里。
#[derive(Clone, Default)]
struct Sprung {
    off: [f32; 2],
    speed: [f32; 2],
    turn: f32,
    spin: f32,
    /// 骨骼上一次的根，挪开以后的根，和梢相对根在哪里；刚拎起来时没有。
    last: Option<[[f32; 2]; 3]>,
}

pub struct Swing {
    carried: Carried,
    springs: Vec<Sprung>,
    /// 每根骨骼相对上一级在哪里，和算好以后在哪里。
    places: Vec<Bone>,
    bones: Vec<Bone>,
    /// 各个部件的第一个顶点；不在这里的为 `None`。
    first: Vec<Option<u32>>,
}

impl Swing {
    /// `parts` 是动作文件里一共有几个部件，`points` 是其中一个有几个顶点。
    pub fn new(carried: Carried, parts: usize, points: impl Fn(usize) -> usize) -> Self {
        let mut first = vec![None; parts];
        let mut at = 0;
        for &part in &carried.parts {
            first[usize::from(part)] = Some(at as u32);
            at += points(usize::from(part));
        }
        let bones = carried.parents.len();
        Self {
            springs: vec![Sprung::default(); carried.springs.len()],
            places: vec![Bone::default(); bones],
            bones: vec![Bone::default(); bones],
            first,
            carried,
        }
    }

    /// 往前走 `seconds`，这段时间里她整个挪了 `shift`；平时的动作在两帧之间 `share` 处。
    pub fn advance(
        &mut self,
        [frame, next]: [usize; 2],
        share: f32,
        seconds: f32,
        shift: [f32; 2],
    ) {
        let count = self.places.len();
        let (from, to) = (
            &self.carried.places[frame * count..],
            &self.carried.places[next * count..],
        );
        for (place, (from, to)) in self.places.iter_mut().zip(from.iter().zip(to)) {
            *place = std::array::from_fn(|side| from[side] + (to[side] - from[side]) * share);
        }
        for &step in &self.carried.order {
            if step >= 0 {
                let bone = step as usize;
                self.bones[bone] = match self.carried.parents[bone] {
                    up if up < 0 => self.places[bone],
                    up => onto(&self.bones[up as usize], &self.places[bone]),
                };
                continue;
            }
            let index = (-1 - step) as usize;
            let spring = &self.carried.springs[index];
            let bone = &mut self.bones[spring.bone];
            self.springs[index].pull(spring, bone, seconds, shift);
            // 有的头发先算梢、再算根，之后还会再算到它，所以记住飘到了哪里
            let up = self.carried.parents[spring.bone];
            if up >= 0 {
                let moved = *bone;
                self.places[spring.bone] = within(&self.bones[up as usize], &moved);
            }
        }
    }

    /// 都停稳了。
    pub fn settled(&self) -> bool {
        self.springs.iter().all(|spring| spring.spin.abs() < STILL)
    }

    /// 有没有这个部件。
    pub fn has(&self, part: usize) -> bool {
        self.first[part].is_some()
    }

    /// 一个部件的顶点在哪里；它不在这里时返回 false。
    pub fn place(&self, part: usize, points: &mut [[f32; 2]]) -> bool {
        let Some(first) = self.first[part] else {
            return false;
        };
        let starts = &self.carried.starts[first as usize..];
        for (point, range) in points.iter_mut().zip(starts.windows(2)) {
            *point = [0.0; 2];
            for pull in &self.carried.pulls[range[0] as usize..range[1] as usize] {
                let [a, b, c, d, x, y] = self.bones[usize::from(pull.bone)];
                point[0] += (a * pull.at[0] + b * pull.at[1] + x) * pull.weight;
                point[1] += (c * pull.at[0] + d * pull.at[1] + y) * pull.weight;
            }
        }
        true
    }
}

impl Sprung {
    /// 骨骼这时本来在 `bone`，换成飘着的样子。
    fn pull(&mut self, spring: &Spring, bone: &mut Bone, seconds: f32, shift: [f32; 2]) {
        let tip = |bone: &Bone| [spring.length * bone[0], spring.length * bone[2]];
        let here = [bone[4], bone[5]];
        let Some([root, pinned, along]) = self.last else {
            self.last = Some([here, here, tip(bone)]);
            return;
        };
        if seconds <= 0.0 {
            return;
        }
        let after = spring.after(seconds);
        let limit = FASTEST * seconds;
        // 她自己挪了，等于上一次的位置往回退了这么多
        let behind = |at: [f32; 2]| [at[0] - shift[0], at[1] - shift[1]];
        let settle = |off: &mut f32, speed: &mut f32| {
            let was = [*off, *speed];
            [*off, *speed] =
                after.map(|[from_off, from_speed]| from_off * was[0] + from_speed * was[1]);
        };
        let root = behind(root);
        for side in 0..2 {
            if spring.shift[side] > 0.0 {
                self.off[side] += ((root[side] - here[side]) * spring.inertia).clamp(-limit, limit);
                settle(&mut self.off[side], &mut self.speed[side]);
                bone[4 + side] += self.off[side] * spring.shift[side];
            }
        }
        let loose = spring.rotate + spring.shear;
        if loose > 0.0 {
            let pinned = behind(pinned);
            let lag = [0, 1]
                .map(|side| (pinned[side] - bone[4 + side]).clamp(-limit, limit) + along[side]);
            let turned = lag[1].atan2(lag[0]) - bone[2].atan2(bone[0]) - self.turn * loose;
            self.turn += (turned - ((turned + PI) / TAU).floor() * TAU) * spring.inertia;
            settle(&mut self.turn, &mut self.spin);
            let across = self.turn * spring.rotate;
            turn(bone, 1, across);
            turn(bone, 0, across + self.turn * spring.shear);
        }
        self.last = Some([here, [bone[4], bone[5]], tip(bone)]);
    }
}

impl Spring {
    /// 过了 `seconds`，挪开多少和多快各由原来的两样变成几成。素材的一步是一个矩阵，这里取它的几分之几次方：屏幕刷得
    /// 多快，晃出来都一样。
    fn after(&self, seconds: f32) -> [[f32; 2]; 2] {
        let steps = seconds / STEP;
        let left = self.damping.max(1e-6);
        let push = self.strength * STEP;
        let one = [[1.0 - push * STEP, STEP], [-push * left, left]];
        let size = left.sqrt();
        let turn = (one[0][0] + one[1][1]) / (2.0 * size);
        // 软的来回晃，硬的直接回去
        let wave: [f32; 2] = if turn < 1.0 {
            let angle = turn.max(-0.9999).acos().max(1e-3);
            [steps, steps - 1.0].map(|at| (at * angle).sin() / angle.sin())
        } else {
            let angle = turn.acosh().max(1e-3);
            [steps, steps - 1.0].map(|at| (at * angle).sinh() / angle.sinh())
        };
        let [times, less] = [size.powf(steps - 1.0) * wave[0], size.powf(steps) * wave[1]];
        [
            [one[0][0] * times - less, one[0][1] * times],
            [one[1][0] * times, one[1][1] * times - less],
        ]
    }
}

/// 把骨骼的一根轴转过一个角度；第 0 根是横轴。
fn turn(bone: &mut Bone, axis: usize, angle: f32) {
    let (sin, cos) = angle.sin_cos();
    let [x, y] = [bone[axis], bone[axis + 2]];
    bone[axis] = cos * x - sin * y;
    bone[axis + 2] = sin * x + cos * y;
}

/// 相对上一级的位置，换成在画面里的。
fn onto(up: &Bone, place: &Bone) -> Bone {
    let [a, b, c, d, x, y] = *up;
    let [p, q, r, s, along, high] = *place;
    [
        a * p + b * r,
        a * q + b * s,
        c * p + d * r,
        c * q + d * s,
        a * along + b * high + x,
        c * along + d * high + y,
    ]
}

/// 反过来：画面里的位置，换成相对上一级的。
fn within(up: &Bone, bone: &Bone) -> Bone {
    let [a, b, c, d, x, y] = *up;
    let size = a * d - b * c;
    if size.abs() < 1e-9 {
        return *bone;
    }
    let back = [d / size, -b / size, -c / size, a / size, 0.0, 0.0];
    let [p, q, r, s, along, high] = *bone;
    onto(&back, &[p, q, r, s, along - x, high - y])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::figure::data::Pull;

    /// 一根竖着的身体，头上挂着一缕三节的头发，梢上贴着一个点。
    fn hair() -> Swing {
        let spring = |bone| Spring {
            bone,
            length: 100.0,
            shift: [0.0; 2],
            rotate: 1.0,
            shear: 0.0,
            inertia: 0.5,
            strength: 100.0,
            damping: 0.85,
        };
        let down = [0.0, 1.0, -1.0, 0.0, 0.0, 1000.0];
        let next = [1.0, 0.0, 0.0, 1.0, 100.0, 0.0];
        Swing::new(
            Carried {
                order: vec![0, 1, -1, 2, -2, 3, -3],
                parents: vec![-1, 0, 1, 2],
                places: vec![[1.0, 0.0, 0.0, 1.0, 0.0, 0.0], down, next, next],
                springs: vec![spring(1), spring(2), spring(3)],
                parts: vec![0],
                pulls: vec![Pull {
                    bone: 3,
                    at: [100.0, 0.0],
                    weight: 1.0,
                }],
                starts: vec![0, 1],
            },
            1,
            |_| 1,
        )
    }

    /// 走几帧，每帧挪这么多，返回发梢相对身体在哪里。
    fn walk(swing: &mut Swing, frames: usize, seconds: f32, shift: [f32; 2]) -> [f32; 2] {
        let mut point = [[0.0; 2]];
        for _ in 0..frames {
            swing.advance([0, 0], 0.0, seconds, shift);
        }
        assert!(swing.place(0, &mut point));
        point[0]
    }

    #[test]
    fn hair_trails_behind_and_comes_back() {
        let mut swing = hair();
        let still = walk(&mut swing, 2, STEP, [0.0; 2]);
        assert!(
            still[0].abs() < 0.01 && (still[1] - 700.0).abs() < 0.01,
            "{still:?}"
        );
        let moving = walk(&mut swing, 20, STEP, [40.0, 0.0]);
        assert!(moving[0] < -50.0 && !swing.settled(), "{moving:?}");
        let after = walk(&mut swing, 300, STEP, [0.0; 2]);
        assert!(after[0].abs() < 1.0 && swing.settled(), "{after:?}");
    }

    #[test]
    fn a_faster_screen_draws_the_same_swing() {
        let slow = walk(&mut hair(), 31, STEP, [20.0, 0.0]);
        let fast = walk(&mut hair(), 91, STEP / 3.0, [20.0 / 3.0, 0.0]);
        let apart = (slow[0] - fast[0]).hypot(slow[1] - fast[1]);
        // 甩开了两百多，差的是走这一步的先后
        assert!(apart < 25.0, "{slow:?} {fast:?}");
    }

    #[test]
    fn small_steps_add_up_to_one() {
        for (strength, damping) in [(100.0, 0.85), (20.0, 0.5), (900.0, 1.0)] {
            let spring = Spring {
                strength,
                damping,
                ..hair().carried.springs.remove(0)
            };
            let walk = |steps: usize| {
                let [a, b] = spring.after(STEP / steps as f32);
                (0..steps).fold([3.0f32, -40.0], |[off, speed], _| {
                    [a[0] * off + a[1] * speed, b[0] * off + b[1] * speed]
                })
            };
            // 照素材的写法走一步
            let speed = -40.0 - 3.0 * strength * STEP;
            let wanted = [3.0 + speed * STEP, speed * damping];
            for steps in [1, 3] {
                let now = walk(steps);
                let apart = (now[0] - wanted[0]).abs() * 100.0 + (now[1] - wanted[1]).abs();
                assert!(apart < 0.1, "{steps} 步：{now:?}，该是 {wanted:?}");
            }
        }
    }
}
