//! 对话旁边的头像什么时候做什么。规矩和网页上画头像的 `figure.ts` 一样：做动作时脸由动作自己画，不叠表情；动作和
//! 表情都是按正脸画的，所以这时头朝前，都结束了才看向对方；眨眼和动嘴能跟着头转。

use std::collections::HashMap;

use serde::Deserialize;

use super::{
    body::{Body, Chance, MIX, Start},
    data::Figure,
};

/// 两次眨眼隔多久（秒）。
const BLINK: [f64; 2] = [2.0, 5.0];
/// 只换表情、没有动作时，表情留几秒。
const FACE_SECONDS: f64 = 3.0;
/// 头像只有这一种姿势。
const POSTURE: &str = "portrait";

/// 做一次反应：脸上的表情和身上的动作，都可以没有。
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Look {
    pub face: Option<String>,
    pub act: Option<String>,
}

/// 动作文件开头里头像自己的那些。
#[derive(Deserialize)]
pub struct Manners {
    /// 圆框的圆心和半径。
    disc: [f32; 3],
    /// 戴着这几件高出、宽出太多的帽子时，换成怎样的圆框；没有这样的帽子时不写。
    #[serde(default)]
    discs: HashMap<String, [f32; 3]>,
    /// 圆框里的底色，从中间到边上，写成 `#rrggbb`。
    pub backdrop: Vec<String>,
    /// 能伸到圆框外面的槽。
    pub outside: Vec<String>,
    moods: HashMap<String, Mood>,
}

/// 一直保持的样子：刚变成这样时做一次动作，之后每隔几秒再做一次。
#[derive(Clone, Default, Deserialize, PartialEq)]
struct Mood {
    face: Option<String>,
    act: Option<String>,
    every: Option<[f64; 2]>,
}

/// 临时换的表情，和留到什么时候；动作做完才开始算。
struct Borrowed {
    face: String,
    until: Option<f64>,
}

pub struct Portrait {
    pub body: Body,
    pub manners: Manners,
    disc: [f32; 3],
    mood: Mood,
    /// 下一次做 `mood` 的动作是什么时候。
    repeat_at: f64,
    borrowed: Option<Borrowed>,
    shown_face: Option<String>,
    blink_at: f64,
    talking: bool,
    target: Option<[f64; 2]>,
    /// 在做动作或者有表情要露，头最晚什么时候转回前面；都没有时为 `None`。
    front_by: Option<f64>,
    chance: Chance,
}

impl Portrait {
    /// 平时的样子，正看着前面。
    ///
    /// `seed` 是随机数从哪里开始，决定什么时候眨眼。
    pub fn new(figure: Figure, seed: u64) -> Result<Self, String> {
        let mut chance = Chance::new(seed);
        let manners: Manners = figure.manners()?;
        Ok(Self {
            disc: manners.disc,
            manners,
            body: Body::new(figure, POSTURE)?,
            mood: Mood::default(),
            repeat_at: f64::INFINITY,
            borrowed: None,
            shown_face: None,
            blink_at: chance.between(BLINK),
            talking: false,
            target: None,
            front_by: None,
            chance,
        })
    }

    /// 圆框现在在哪里。
    pub fn disc(&self) -> [f32; 3] {
        self.disc
    }

    /// 戴上这几件配饰，别的都摘下；停着的时候也马上换。
    pub fn wear(&mut self, trinkets: &[String]) {
        let mut own = trinkets
            .iter()
            .filter_map(|name| self.manners.discs.get(name));
        self.disc = own.next().copied().unwrap_or(self.manners.disc);
        self.body.wear(trinkets);
        self.body.pose();
    }

    /// 换成一种一直保持的样子。
    pub fn feel(&mut self, name: &str) -> Result<(), String> {
        let mood = self.manners.moods.get(name).cloned();
        let mood = mood.ok_or("动作文件里没有这种样子")?;
        if mood == self.mood {
            return Ok(());
        }
        if let Some(act) = &mood.act {
            self.body.act(act, Start::default());
        }
        self.mood = mood;
        self.repeat_later();
        Ok(())
    }

    /// 做一次反应，做完回到原来的样子。
    pub fn react(&mut self, look: &Look) {
        if let Some(act) = &look.act {
            self.body.act(act, Start::default());
        }
        self.borrowed = look.face.clone().map(|face| Borrowed { face, until: None });
    }

    /// 看向一处：左右和上下，各在 -1 到 1 之间，右和上为正；看正前方时为 `None`。
    pub fn look(&mut self, at: Option<[f64; 2]>) {
        self.target = at.map(|at| at.map(|side| side.clamp(-1.0, 1.0)));
    }

    /// 动嘴，直到停下。
    pub fn talk(&mut self, on: bool) {
        if on != self.talking {
            self.talking = on;
            let how = self.body.talks().next().map(|talk| (talk.to_owned(), true));
            self.body.talk(
                how.as_ref()
                    .filter(|_| on)
                    .map(|(talk, again)| (talk.as_str(), *again)),
            );
        }
    }

    /// 往前走一段时间。
    pub fn advance(&mut self, seconds: f64) {
        self.body.advance(seconds, [0.0; 2]);
        let clock = self.body.clock();
        if clock >= self.repeat_at {
            if !self.body.acting()
                && let Some(act) = &self.mood.act
            {
                self.body.act(act, Start::default());
            }
            self.repeat_later();
        }
        self.express(seconds);
        let to = self
            .target
            .filter(|_| self.front_by.is_none())
            .unwrap_or([0.0; 2]);
        self.body.glance(to, self.front_by, seconds);
        self.body.pose();
    }

    fn repeat_later(&mut self) {
        self.repeat_at = match (&self.mood.act, self.mood.every) {
            (Some(_), Some(every)) => self.body.clock() + self.chance.between(every),
            _ => f64::INFINITY,
        };
    }

    /// 换表情，没有表情要露时偶尔眨眼。
    fn express(&mut self, seconds: f64) {
        let (clock, acting) = (self.body.clock(), self.body.acting());
        if let Some(borrowed) = &mut self.borrowed
            && !acting
        {
            borrowed.until.get_or_insert(clock + FACE_SECONDS);
        }
        let over = |borrowed: &Borrowed| borrowed.until.is_some_and(|until| clock >= until);
        if self.borrowed.as_ref().is_some_and(over) {
            self.borrowed = None;
        }
        let borrowed = self.borrowed.as_ref().map(|borrowed| &borrowed.face);
        let wanted = borrowed
            .or(self.mood.face.as_ref())
            .filter(|_| !acting)
            .cloned();
        let plain = wanted.is_none() && !acting;
        self.front_by = if plain {
            None
        } else {
            self.front_by.or(Some(clock - seconds + MIX))
        };
        // 头转正了表情才露出来
        let showing = wanted.filter(|_| self.body.gaze() == [0.0; 2]);
        if showing != self.shown_face {
            self.body.face(showing.as_deref());
            self.shown_face = showing;
            self.body.wide();
            self.blink_at = clock + self.chance.between(BLINK);
        }
        if plain && clock >= self.blink_at {
            self.blink_at = clock + self.body.blink() + self.chance.between(BLINK);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{super::sample::figure, *};

    const FRAME: f64 = 1.0 / 30.0;

    fn her() -> Portrait {
        with(json!({}))
    }

    /// `trinkets` 是文件开头里配饰的那几项。
    fn with(trinkets: Value) -> Portrait {
        let mut more = json!({
            "disc": [0, 0, 1], "discs": { "hat": [1, 0, 2] }, "backdrop": ["#ffffff"], "outside": [],
            "moods": { "idle": {}, "busy": { "act": "wave", "every": [5, 5] } },
        });
        more.as_object_mut()
            .unwrap()
            .extend(trinkets.as_object().unwrap().clone());
        Portrait::new(figure(more, &[(POSTURE, &[("wave", 100)])]), 7).unwrap()
    }

    /// 往前走这么多秒，返回路上每一帧在哪里。
    fn walk(her: &mut Portrait, seconds: f64) -> Vec<f32> {
        let frames = (seconds / FRAME).round() as usize;
        let mut step = || {
            her.body.wait();
            her.advance(FRAME);
            her.body.points[0][0]
        };
        (0..frames).map(|_| step()).collect()
    }

    fn wave(face: Option<&str>) -> Look {
        Look {
            act: Some("wave".into()),
            face: face.map(str::to_owned),
        }
    }

    #[test]
    fn an_act_is_eased_into_and_out_of() {
        let mut her = her();
        her.react(&wave(None));
        let path = walk(&mut her, 3.0);
        assert!(path.iter().any(|&at| (at - 100.0).abs() < 0.01), "{path:?}");
        assert!(path.last().unwrap().abs() < 0.01, "{path:?}");
        let jump = path
            .windows(2)
            .map(|two| (two[1] - two[0]).abs())
            .fold(0.0, f32::max);
        assert!(jump < 20.0, "一帧里跳了 {jump}");
    }

    #[test]
    fn a_face_waits_for_the_act_to_end() {
        let mut her = her();
        her.react(&wave(Some("smile")));
        walk(&mut her, 0.8);
        assert_eq!(her.body.held, [1]);
        walk(&mut her, 1.0);
        assert_eq!(her.body.held, [0]);
        walk(&mut her, FACE_SECONDS);
        assert_eq!(her.body.held, [1]);
    }

    #[test]
    fn hair_follows_the_head_a_moment_later() {
        let mut her = her();
        her.look(Some([1.0, 0.0]));
        let path = walk(&mut her, 2.0);
        // 头这时已经转了将近两成，头发还在原处
        assert!(path[0].abs() < 0.01, "{path:?}");
        assert!(path.is_sorted(), "{path:?}");
        assert!((path.last().unwrap() - 10.0).abs() < 0.2, "{path:?}");
    }

    #[test]
    fn a_mood_repeats_its_act() {
        let mut her = her();
        her.feel("busy").unwrap();
        walk(&mut her, 3.0);
        assert!(her.body.points[0][0].abs() < 0.01);
        assert!(walk(&mut her, 3.0).iter().any(|&at| at > 99.0));
        assert!(her.feel("没有的样子").is_err());
    }

    #[test]
    fn a_wide_hat_brings_its_own_frame() {
        // 她唯一的部件当作帽子占的位置
        let hat = json!({ "bare": [[1, 0]], "trinkets": { "hat": [[1, 1]] } });
        let mut her = with(hat);
        assert_eq!(
            (her.body.held.as_slice(), her.disc()),
            ([0].as_slice(), [0.0, 0.0, 1.0])
        );
        her.wear(&["hat".into()]);
        assert_eq!(
            (her.body.held.as_slice(), her.disc()),
            ([1].as_slice(), [1.0, 0.0, 2.0])
        );
        her.wear(&[]);
        assert_eq!(
            (her.body.held.as_slice(), her.disc()),
            ([0].as_slice(), [0.0, 0.0, 1.0])
        );
    }
}
