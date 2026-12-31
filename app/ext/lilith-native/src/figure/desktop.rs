//! 站在桌面上的她什么时候做什么。身体、脸和嘴各管各的，谁什么时候能动照素材原来的用法：做动作时脸由动作自己画，
//! 不叠表情；坐着、躺着只换表情，不做站着的动作；动作只在它该出现的场合做，不拿来随机凑数。说什么、什么时候说由
//! 外面定，这里只管演出来。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::{
    body::{Body, Chance, Start},
    data::Figure,
    portrait::Look,
};

/// 淡出和淡入各多久（秒）。
const FADE: f64 = 0.2;
/// 以下都是秒：两次眨眼的间隔，两次发呆表情的间隔，拎过之后多久整理衣服，发呆的表情露多久。
const BLINK: [f64; 2] = [2.0, 5.0];
const DRIFT: [f64; 2] = [90.0, 240.0];
const TIDY_AFTER: f64 = 3.0;
const DRIFT_SECONDS: f64 = 1.0;
/// 鼠标停在身上时有多大可能露出一点表情，和两次至少隔多少秒。
const NOTICE_ODDS: f64 = 0.4;
const NOTICE: [f64; 2] = [60.0, 180.0];

/// 左、下、宽、高，用骨骼坐标，原点在脚下。
type Area = [f64; 4];

/// 动作文件开头里她平时怎么行动。
#[derive(Deserialize)]
struct Manners {
    height: f64,
    tall: f64,
    r#box: Area,
    eyes: Eyes,
    talk: Ways,
    drifts: Vec<String>,
    moods: HashMap<String, Look>,
    manners: HashMap<String, Manner>,
}

/// 鼠标离 `center` 不超过 `reach` 时才看。
#[derive(Deserialize)]
struct Eyes {
    center: [f64; 2],
    reach: f64,
}

/// 说话的口型：满 `length` 个字用长的，表情名里有 `sadness` 中的一个时用 `sad` 那两个。
#[derive(Deserialize)]
struct Ways {
    short: String,
    long: String,
    sad: [String; 2],
    sadness: Vec<String>,
    length: usize,
}

/// 一种姿势里她怎么行动，动作名都去掉了 `family` 这个前缀。
#[derive(Clone, Deserialize)]
struct Manner {
    family: String,
    /// 拎起来先变成哪种姿势；没写的拎着时不变。
    lifted: Option<String>,
    /// 睡着了，不说话。
    #[serde(default)]
    asleep: bool,
    rub: Option<String>,
    dance: Option<String>,
    tidy: Option<String>,
    /// 做到一半被点到时改做的。
    #[serde(default)]
    startled: HashMap<String, String>,
    /// 睡着被碰到时做的。
    stirred: Option<String>,
    fidgets: Option<Fidgets>,
    r#box: Area,
    outline: Area,
    touch: Area,
    areas: HashMap<String, Area>,
}

/// 没事时隔 `every` 秒从 `acts` 里做一个，同一个至少隔 `rest` 秒。
#[derive(Clone, Deserialize)]
struct Fidgets {
    every: [f64; 2],
    #[serde(default)]
    rest: f64,
    acts: Vec<String>,
}

/// 她占的地方，相对脚下的 `[左, 上, 宽, 高]`，以平时那么高的她为准（逻辑像素）。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spots {
    /// 连动作一起最多画到哪里，没做动作时画到哪里。
    pub r#box: Area,
    pub outline: Area,
    /// 能点到的范围，和身上的几处。
    pub touch: Area,
    pub areas: HashMap<String, Area>,
}

/// 画好以后告诉外面的：平时多高，换姿势时最多画到哪里，每种姿势占哪些地方。
#[derive(Clone, Serialize)]
pub struct Ready {
    pub height: f64,
    pub reach: Area,
    pub postures: HashMap<String, Spots>,
}

/// 要告诉外面的事。
#[derive(Debug, PartialEq)]
pub enum Event {
    /// 换成了这种姿势，能点的范围跟着变了。
    Posed(String),
    /// 看不见了，等外面把窗口挪好。
    Hidden(String),
}

/// 正在说的话：第几句、多长，配什么表情和动作。
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Said {
    pub id: u64,
    #[serde(default)]
    pub length: usize,
    pub face: Option<String>,
    pub act: Option<String>,
}

/// 一直做下去的动作，因为什么。
#[derive(Clone, Copy, PartialEq)]
enum Holding {
    Rubbed,
    Sounding,
    Dancing,
}

/// 正在换姿势，换到哪一步了；`to` 是要换成的。
enum Moving {
    /// 有动作直接接过去的。
    Across {
        to: String,
    },
    /// 走开前的动作。
    Leaving {
        to: String,
    },
    FadingOut {
        to: String,
        since: f64,
    },
    /// 看不见了，等窗口挪好；`since` 是从什么时候等起。
    Unseen {
        to: String,
        since: f64,
    },
    /// 回来时的动作正在解开。
    Entering,
    FadingIn {
        since: f64,
    },
}

pub struct Desktop {
    pub body: Body,
    manners: Manners,
    /// 骨骼坐标乘上它是平时那么高的她的逻辑像素。
    scale: f64,
    name: String,
    manner: Manner,
    wanted: String,
    moving: Option<Moving>,
    pub opacity: f32,
    mood: Look,
    said: Option<Said>,
    /// 声音还在响，手还在摸，有音乐在放，拎在手里。
    pub sounding: bool,
    /// 说完了一句，下一句还没开口。
    pub pausing: bool,
    pub rubbing: bool,
    pub music: bool,
    /// 这里站不下，头会到屏幕外面：换姿势时不站着做动作，隐去再出来。
    pub cramped: bool,
    held: bool,
    /// 要看的地方，相对脚下的骨骼坐标。
    target: Option<[f64; 2]>,
    watching: bool,
    /// 正在做的动作，和它要不要一直做下去。
    doing: Option<String>,
    holding: Option<Holding>,
    /// 脸上现在的表情，能不能换；发呆的表情露到什么时候。
    shown: Option<String>,
    masked: bool,
    drifting: Option<f64>,
    blink_at: f64,
    drift_at: f64,
    notice_at: f64,
    fidget_at: f64,
    tidy_at: f64,
    done: HashMap<String, f64>,
    chance: Chance,
    pub events: Vec<Event>,
}

impl Desktop {
    pub fn new(figure: Figure, posture: &str, seed: u64) -> Result<Self, String> {
        let manners: Manners = figure.manners()?;
        let manner = manners.manners.get(posture).cloned();
        let manner = manner.ok_or_else(|| format!("动作文件里没有 {posture} 这种姿势"))?;
        let mut chance = Chance::new(seed);
        let mut her = Self {
            body: Body::new(figure, posture)?,
            scale: manners.height / manners.tall,
            manners,
            name: posture.to_owned(),
            manner,
            wanted: posture.to_owned(),
            moving: None,
            opacity: 1.0,
            mood: Look::default(),
            said: None,
            sounding: false,
            pausing: false,
            rubbing: false,
            music: false,
            cramped: false,
            held: false,
            target: None,
            watching: false,
            doing: None,
            holding: None,
            shown: None,
            masked: false,
            drifting: None,
            blink_at: chance.between(BLINK),
            drift_at: chance.between(DRIFT),
            notice_at: 0.0,
            fidget_at: 0.0,
            tidy_at: f64::INFINITY,
            done: HashMap::new(),
            chance,
            events: Vec::new(),
        };
        her.rest();
        Ok(her)
    }

    pub fn ready(&self) -> Ready {
        let area = |[left, bottom, width, tall]: Area| {
            [left, -bottom - tall, width, tall].map(|side| side * self.scale)
        };
        let spots = |manner: &Manner| Spots {
            r#box: area(manner.r#box),
            outline: area(manner.outline),
            touch: area(manner.touch),
            areas: manner
                .areas
                .iter()
                .map(|(name, at)| (name.clone(), area(*at)))
                .collect(),
        };
        Ready {
            height: self.manners.height,
            reach: area(self.manners.r#box),
            postures: self
                .manners
                .manners
                .iter()
                .map(|(name, manner)| (name.clone(), spots(manner)))
                .collect(),
        }
    }

    /// 骨骼坐标乘上它是平时那么高的她的逻辑像素。
    pub fn scale(&self) -> f64 {
        self.scale
    }

    fn clock(&self) -> f64 {
        self.body.clock()
    }

    fn acting(&self) -> bool {
        self.moving.is_none() && self.body.acting()
    }

    fn full(&self, short: &str) -> String {
        format!("{}_{short}", self.manner.family)
    }

    /// 做一次动作，做完回到平时的样子。这种姿势没有这个动作，或者正忙着时不做，返回 false。
    pub fn act(&mut self, short: &str) -> bool {
        self.act_on(short, None)
    }

    fn act_on(&mut self, short: &str, holding: Option<Holding>) -> bool {
        if self.body.acting() || self.moving.is_some() || self.held {
            return false;
        }
        let name = self.full(short);
        if !self.body.act(&name, Start::default()) {
            return false;
        }
        if self.manner.tidy.as_deref() == Some(short) {
            self.tidy_at = f64::INFINITY;
        }
        self.done.insert(short.to_owned(), self.clock());
        self.doing = Some(name);
        self.holding = holding;
        self.rest();
        true
    }

    /// 该是什么姿势；换到一半又要换别的，就接着换过去，拎在手里时等放下再换。
    pub fn pose(&mut self, posture: &str) {
        if self.wanted != posture && self.manners.manners.contains_key(posture) {
            self.wanted = posture.to_owned();
        }
    }

    /// 窗口挪好了，可以出现了。
    pub fn arrived(&mut self) {
        let Some(Moving::Unseen { to, .. }) = &self.moving else {
            return;
        };
        let to = to.clone();
        let last = std::mem::replace(&mut self.name, to.clone());
        self.took(&to);
        let start = Start {
            sudden: true,
            ..Start::default()
        };
        let entered = [last.as_str(), "*"]
            .iter()
            .any(|from| self.body.turn(&to, Some(&format!("enter:{from}")), start));
        if !entered {
            self.body.turn(&to, None, start);
        }
        self.moving = Some(Moving::Entering);
    }

    pub fn feel(&mut self, mood: &str) {
        let mood = self
            .manners
            .moods
            .get(mood)
            .or(self.manners.moods.get("calm"));
        let mood = mood.cloned().unwrap_or_default();
        if mood != self.mood {
            let act = mood.act.clone();
            self.mood = mood;
            if let Some(act) = act {
                self.act(&act);
            }
        }
    }

    /// 开始说一句话，或者说完了：能做动作就做动作，不能就换表情。动作里能重复的那一段一直做到声音停。
    pub fn say(&mut self, said: Option<Said>) {
        if said.as_ref().map(|said| said.id) == self.said.as_ref().map(|said| said.id) {
            return;
        }
        self.said = said;
        self.body.talk(None);
        if let Some(act) = self.said.as_ref().and_then(|said| said.act.clone()) {
            self.act_on(&act, Some(Holding::Sounding));
        }
    }

    /// 摸头；手一直在就一直做。
    pub fn rub(&mut self, on: bool) {
        if on
            && !self.rubbing
            && let Some(rub) = self.manner.rub.clone()
        {
            self.act_on(&rub, Some(Holding::Rubbed));
        }
        self.rubbing = on;
    }

    /// 被点到：正做着的动作有被吓一跳的样子时改做那个，睡着时动一下。
    pub fn poke(&mut self) {
        let doing = self.doing.as_deref().filter(|_| self.acting());
        let startled = self
            .manner
            .startled
            .iter()
            .find(|(some, _)| doing == Some(&self.full(some)));
        if let Some((_, startled)) = startled {
            let name = self.full(startled);
            self.body.act(
                &name,
                Start {
                    sudden: true,
                    ..Start::default()
                },
            );
            self.doing = Some(name);
            self.holding = None;
        } else if let Some(stirred) = self.manner.stirred.clone() {
            self.act(&stirred);
        }
    }

    /// 鼠标停在身上：偶尔露出一点表情。
    pub fn notice(&mut self) {
        if self.clock() >= self.notice_at && self.chance.between([0.0, 1.0]) <= NOTICE_ODDS {
            self.notice_at = self.clock() + self.chance.between(NOTICE);
            self.drift_at = self.clock();
        }
    }

    /// 拎起来，或者放下。拎起来时不管在做什么都停下，躺着、坐着的先变成能拎的样子。
    pub fn hold(&mut self, on: bool) {
        if on == self.held {
            return;
        }
        self.held = on;
        if on {
            let to = self
                .manner
                .lifted
                .clone()
                .unwrap_or_else(|| self.name.clone());
            self.body.lift(&to);
            self.took(&to);
            self.moving = None;
            self.opacity = 1.0;
        } else {
            self.body.land();
            self.tidy_at = self.clock() + TIDY_AFTER;
            self.rest();
        }
    }

    /// 看着一处，相对脚下的骨骼坐标；`None` 表示不看哪里。
    pub fn look(&mut self, at: Option<[f64; 2]>) {
        self.target = at;
    }

    /// 往前走一段时间，这期间她整个挪了 `shift`（骨骼坐标）。
    pub fn advance(&mut self, seconds: f64, shift: [f32; 2]) {
        self.body.advance(seconds, shift);
        self.move_on();
        self.fidget();
        self.repeat();
        self.express();
        self.mouth();
        self.follow(seconds);
        self.body.pose();
    }

    /// 从现在起是这种姿势了。
    fn took(&mut self, posture: &str) {
        if let Some(manner) = self.manners.manners.get(posture) {
            self.manner = manner.clone();
        }
        self.name = posture.to_owned();
        self.doing = None;
        self.holding = None;
        self.rest();
        self.events.push(Event::Posed(posture.to_owned()));
    }

    /// 换姿势，走到下一步。
    fn move_on(&mut self) {
        let clock = self.clock();
        match &self.moving {
            None if self.held || self.wanted == self.name => {}
            None => {
                let to = self.wanted.clone();
                self.doing = None;
                self.holding = None;
                let stays = Start {
                    stays: true,
                    ..Start::default()
                };
                self.moving = Some(if self.cramped {
                    Moving::FadingOut { to, since: clock }
                } else if self.body.turn(
                    &to,
                    Some(&format!("from:{}", self.name)),
                    Start::default(),
                ) {
                    Moving::Across { to }
                } else if [to.as_str(), "*"]
                    .iter()
                    .any(|next| self.body.act(&format!("leave:{next}"), stays))
                {
                    Moving::Leaving { to }
                } else {
                    Moving::FadingOut { to, since: clock }
                });
            }
            Some(Moving::Across { to }) if self.body.finished() => {
                let to = to.clone();
                self.took(&to);
                self.moving = None;
            }
            Some(Moving::Leaving { to }) if self.body.finished() => {
                self.moving = Some(Moving::FadingOut {
                    to: to.clone(),
                    since: clock,
                });
            }
            Some(Moving::FadingOut { to, since }) => {
                let left = 1.0 - (clock - since) / FADE;
                self.opacity = eased(left);
                if left <= 0.0 {
                    let to = to.clone();
                    self.events.push(Event::Hidden(to.clone()));
                    self.moving = Some(Moving::Unseen { to, since: clock });
                }
            }
            // 外面没有回音也不能一直看不见
            Some(Moving::Unseen { since, .. }) if clock - since > 1.0 => self.arrived(),
            Some(Moving::Entering) if !self.body.loading() => {
                self.moving = Some(Moving::FadingIn { since: clock })
            }
            Some(Moving::FadingIn { since }) => {
                let share = (clock - since) / FADE;
                self.opacity = eased(share);
                if share >= 1.0 && self.body.finished() {
                    self.moving = None;
                }
            }
            _ => {}
        }
    }

    /// 一直做下去的动作，做到要重复的那一段末尾就从头再来，直到该停了。
    fn repeat(&mut self) {
        let (Some(holding), Some(doing)) = (self.holding, &self.doing) else {
            return;
        };
        let on = match holding {
            Holding::Rubbed => self.rubbing,
            Holding::Sounding => self.sounding,
            Holding::Dancing => self.music && self.said.is_none(),
        };
        let Some([from, to]) = self.body.figure.header.loops.get(doing).copied() else {
            return;
        };
        if on
            && self
                .body
                .acted()
                .is_some_and(|at| at >= to && at < to + 0.5)
        {
            self.body.seek(from);
        }
    }

    /// 脸上：做动作、换姿势、被拎着和睡着时什么都不叠；有话说或有心情时换表情，没有时偶尔眨眼。
    fn express(&mut self) {
        let clock = self.clock();
        let masked =
            !self.body.blinks() || self.body.acting() || self.held || self.moving.is_some();
        let said = self.said.as_ref().and_then(|said| said.face.as_ref());
        let wants = said
            .or(self.mood.face.as_ref())
            .filter(|_| !masked)
            .cloned();
        if masked != self.masked || wants != self.shown {
            self.body.face(wants.as_deref());
            (self.masked, self.shown) = (masked, wants.clone());
            self.drifting = None;
            self.body.wide();
            self.blink_at = clock + self.chance.between(BLINK);
        }
        if masked || wants.is_some() {
            return;
        }
        if let Some(until) = self.drifting {
            if clock >= until {
                self.drifting = None;
                self.body.face(None);
            }
            return;
        }
        if self.said.is_none() && !self.watching && clock >= self.drift_at {
            let some = self.chance.pick(&self.manners.drifts).cloned();
            self.body.face(some.as_deref());
            self.drifting = Some(clock + DRIFT_SECONDS);
            self.drift_at = clock + self.chance.between(DRIFT);
            self.blink_at = clock + DRIFT_SECONDS + self.chance.between(BLINK);
        } else if clock >= self.blink_at {
            self.blink_at = clock + self.body.blink() + self.chance.between(BLINK);
        }
    }

    /// 嘴：说一句话动一次，话长就接着动，说完就闭上。
    fn mouth(&mut self) {
        let said = self
            .said
            .as_ref()
            .filter(|said| said.length > 0 && !self.manner.asleep);
        let Some(said) = said else {
            return;
        };
        if self.body.talking() {
            return;
        }
        let Ways {
            short,
            long,
            sad,
            sadness,
            length,
        } = &self.manners.talk;
        let down = said
            .face
            .as_ref()
            .is_some_and(|face| sadness.iter().any(|word| face.contains(word)));
        let [short, long] = if down {
            [&sad[0], &sad[1]]
        } else {
            [short, long]
        };
        let wanted = if said.length >= *length { long } else { short };
        // 躺着时只有一种动法
        let ways: Vec<_> = self.body.talks().collect();
        let how = ways.iter().find(|&way| way == wanted).or(ways.first());
        if let Some(how) = how.map(|how| (*how).to_owned()) {
            self.body.talk(Some((&how, false)));
        }
    }

    /// 没事时做的小动作。
    fn fidget(&mut self) {
        if self.said.is_some() || self.held || self.moving.is_some() || self.body.acting() {
            return;
        }
        if self.music
            && let Some(dance) = self.manner.dance.clone()
            && self.act_on(&dance, Some(Holding::Dancing))
        {
            return;
        }
        if self.clock() >= self.tidy_at {
            self.tidy_at = f64::INFINITY;
            if let Some(tidy) = self.manner.tidy.clone() {
                self.act(&tidy);
                return;
            }
        }
        let Some(fidgets) = &self.manner.fidgets else {
            return;
        };
        let clock = self.clock();
        if clock < self.fidget_at || self.mood.face.is_some() {
            return;
        }
        let rested = |some: &&String| {
            self.done
                .get(*some)
                .is_none_or(|at| clock - at >= fidgets.rest)
        };
        let ready: Vec<_> = fidgets.acts.iter().filter(rested).cloned().collect();
        self.rest();
        if let Some(some) = self.chance.pick(&ready).cloned() {
            self.act(&some);
        }
    }

    /// 有了动静，小动作重新算起。
    fn rest(&mut self) {
        if let Some(fidgets) = &self.manner.fidgets {
            self.fidget_at = self.clock() + self.chance.between(fidgets.every);
        }
    }

    /// 眼睛跟着鼠标；做动作、说话时看前面，接连说几句时中间也是，免得说一句转一次头。动作一放完就开始转，和身体
    /// 过渡回平时的样子同时进行。
    fn follow(&mut self, seconds: f64) {
        let busy = self.said.is_some()
            || self.pausing
            || self.held
            || self.moving.is_some()
            || !self.body.finished()
            || self.mood.face.is_some();
        let Eyes { center, reach } = &self.manners.eyes;
        let near = |at: &[f64; 2]| (at[0] - center[0]).hypot(at[1] - center[1]) <= *reach;
        let seen = self.target.filter(|at| !busy && near(at));
        let to = seen.and_then(|at| Some(self.body.sight()?.toward(at)));
        self.watching = to.is_some();
        self.body.glance(to.unwrap_or([0.0; 2]), None, seconds);
    }
}

/// 淡出淡入时两头慢、中间快。
fn eased(share: f64) -> f32 {
    let share = share.clamp(0.0, 1.0);
    (share * share * (3.0 - 2.0 * share)) as f32
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{
        super::sample::{ACT, figure},
        *,
    };

    const FRAME: f64 = 1.0 / 30.0;

    /// 站着能挥手、摸头，坐下有动作接过去，躺下要先走开再出现。
    fn her() -> Desktop {
        let area = json!([-1, 0, 2, 4]);
        let manner = |more: serde_json::Value| {
            let mut manner = json!({
                "family": "stand", "box": area, "outline": area, "touch": area, "areas": { "head": area },
            });
            manner
                .as_object_mut()
                .unwrap()
                .extend(more.as_object().unwrap().clone());
            manner
        };
        let more = json!({
            "height": 40, "tall": 4, "box": area, "eyes": { "center": [0, 0], "reach": 1000 },
            "talk": { "short": "short", "long": "long", "sad": ["short", "long"], "sadness": ["sad"], "length": 10 },
            "drifts": [], "moods": { "calm": {}, "happy": { "face": "smile" } },
            "loops": { "stand_rub": [0.2, 0.6] },
            "manners": {
                "stand": manner(json!({ "rub": "rub", "startled": { "nap": "jump" } })),
                "sofa": manner(json!({ "family": "sofa", "lifted": "stand" })),
                "lie": manner(json!({ "family": "lie", "lifted": "stand", "asleep": true })),
            },
        });
        let poses: [(&str, &[(&str, i16)]); 3] = [
            (
                "stand",
                &[
                    ("stand_wave", 100),
                    ("stand_rub", 60),
                    ("stand_nap", 40),
                    ("stand_jump", 200),
                    ("leave:*", 30),
                ],
            ),
            ("sofa", &[("from:stand", 50), ("leave:*", 30)]),
            ("lie", &[("enter:*", 70)]),
        ];
        Desktop::new(figure(more, &poses), "stand", 7).unwrap()
    }

    fn walk(her: &mut Desktop, seconds: f64) -> Vec<f32> {
        let frames = (seconds / FRAME).round() as usize;
        let mut step = || {
            her.body.wait();
            her.advance(FRAME, [0.0; 2]);
            her.body.points[0][0]
        };
        (0..frames).map(|_| step()).collect()
    }

    fn most(path: &[f32]) -> f32 {
        path.iter().copied().fold(0.0, f32::max)
    }

    #[test]
    fn she_tells_where_she_is_in_points_below_and_right_of_her_feet() {
        let ready = her().ready();
        assert_eq!(ready.height, 40.0);
        assert_eq!(ready.postures["stand"].touch, [-10.0, -40.0, 20.0, 40.0]);
        assert_eq!(ready.postures.len(), 3);
    }

    #[test]
    fn acts_wait_their_turn() {
        let mut her = her();
        assert!(her.act("wave"));
        walk(&mut her, 0.5);
        assert!(!her.act("rub"), "还在挥手");
        assert!(!her.act("没有的动作"));
        walk(&mut her, 1.0);
        assert!(her.act("rub"));
    }

    #[test]
    fn rubbing_goes_on_until_the_hand_leaves() {
        let mut her = her();
        her.rub(true);
        assert!(most(&walk(&mut her, 5.0)[120..]) > 50.0);
        her.rub(false);
        walk(&mut her, 2.0);
        assert!(most(&walk(&mut her, 1.0)) < 0.01);
    }

    #[test]
    fn a_poke_startles_only_what_can_be_startled() {
        let mut her = her();
        her.act("wave");
        walk(&mut her, 0.3);
        her.poke();
        assert!(most(&walk(&mut her, 2.0)) < 101.0);
        her.act("nap");
        walk(&mut her, 0.3);
        her.poke();
        assert!(most(&walk(&mut her, 0.5)) > 199.0);
    }

    #[test]
    fn she_sits_down_in_one_motion() {
        let mut her = her();
        her.pose("sofa");
        assert!(most(&walk(&mut her, 0.8)) > 49.0);
        assert!(her.events.is_empty());
        walk(&mut her, 0.5);
        assert_eq!(her.events, [Event::Posed("sofa".into())]);
        assert_eq!(her.opacity, 1.0);
    }

    #[test]
    fn she_does_not_sit_down_from_where_she_cannot_stand() {
        let mut her = her();
        her.cramped = true;
        her.pose("sofa");
        walk(&mut her, 0.4);
        assert_eq!(her.events, [Event::Hidden("sofa".into())]);
        her.arrived();
        walk(&mut her, 0.5);
        assert_eq!((her.opacity, her.body.posture()), (1.0, "sofa"));
    }

    #[test]
    fn she_lies_down_out_of_sight() {
        let mut her = her();
        her.pose("lie");
        walk(&mut her, ACT + 0.4);
        assert_eq!(her.events, [Event::Hidden("lie".into())]);
        assert_eq!(her.opacity, 0.0);
        walk(&mut her, 0.5);
        assert_eq!(her.opacity, 0.0, "窗口还没挪好");
        her.arrived();
        assert_eq!(her.events[1..], [Event::Posed("lie".into())]);
        assert!(most(&walk(&mut her, 0.5)) > 69.0);
        assert_eq!(her.opacity, 1.0);
    }

    #[test]
    fn she_shows_up_even_if_nobody_moves_the_window() {
        let mut her = her();
        her.pose("lie");
        walk(&mut her, 4.0);
        assert_eq!((her.opacity, her.body.posture()), (1.0, "lie"));
    }

    #[test]
    fn picking_her_up_stops_everything() {
        let mut her = her();
        her.pose("lie");
        walk(&mut her, 1.3);
        assert!(her.opacity < 1.0);
        her.hold(true);
        walk(&mut her, 0.3);
        assert_eq!((her.opacity, her.body.posture()), (1.0, "stand"));
        assert!(!her.act("wave"));
        walk(&mut her, 1.0);
        assert_eq!((her.opacity, her.body.posture()), (1.0, "stand"));
        her.hold(false);
        walk(&mut her, 4.0);
        assert_eq!(her.body.posture(), "lie", "放下以后接着换");
    }

    #[test]
    fn picking_her_up_right_after_putting_her_down_keeps_her_carried() {
        let mut her = her();
        her.hold(true);
        walk(&mut her, 1.0);
        her.hold(false);
        her.pose("lie");
        // 走开的动作正在解开
        her.advance(FRAME, [0.0; 2]);
        her.hold(true);
        assert!(most(&walk(&mut her, 2.0)) < 0.01, "没有接着走开");
    }

    #[test]
    fn she_moves_her_mouth_and_smiles_while_talking() {
        let mut her = her();
        her.say(Some(Said {
            id: 1,
            length: 30,
            ..Said::default()
        }));
        walk(&mut her, 0.1);
        assert!(her.body.talking());
        her.say(None);
        walk(&mut her, 0.1);
        assert!(!her.body.talking());
        her.feel("happy");
        walk(&mut her, 0.1);
        assert_eq!(her.body.held, [0], "换上了笑脸");
    }

    /// 鼠标在她右边。
    fn watched() -> Desktop {
        let mut her = her();
        her.look(Some([100.0, 0.0]));
        walk(&mut her, 1.0);
        assert!(her.body.gaze()[0] > 0.9);
        her
    }

    #[test]
    fn she_watches_only_a_pointer_that_is_near() {
        let mut her = watched();
        her.look(Some([5000.0, 0.0]));
        walk(&mut her, 2.0);
        assert_eq!(her.body.gaze(), [0.0; 2]);
    }

    #[test]
    fn she_looks_ahead_until_she_has_said_everything() {
        let mut her = watched();
        let line = |id| {
            Some(Said {
                id,
                length: 5,
                ..Said::default()
            })
        };
        her.say(line(1));
        walk(&mut her, 2.0);
        assert_eq!(her.body.gaze(), [0.0; 2]);
        her.pausing = true;
        her.say(None);
        walk(&mut her, 1.0);
        assert_eq!(her.body.gaze(), [0.0; 2], "还有下一句");
        her.pausing = false;
        her.say(line(2));
        walk(&mut her, 1.0);
        assert_eq!(her.body.gaze(), [0.0; 2]);
        her.say(None);
        walk(&mut her, 0.1);
        assert!(her.body.gaze()[0] > 0.1, "说完就看");
    }

    #[test]
    fn she_looks_ahead_until_the_act_is_over() {
        let mut her = watched();
        her.act("wave");
        let mut before = her.body.gaze()[0];
        while !her.body.finished() {
            walk(&mut her, FRAME);
            assert!(her.body.gaze()[0] <= before || her.body.finished());
            before = her.body.gaze()[0];
        }
        assert!(before < 0.3, "做动作时看前面");
        walk(&mut her, 0.1);
        let turning = her.body.gaze()[0];
        assert!(
            turning > before && turning < 0.9,
            "放完就转，不是一下转过去"
        );
        walk(&mut her, 1.0);
        assert!(her.body.gaze()[0] > 0.9);
    }

    #[test]
    fn she_watches_as_soon_as_she_is_put_down() {
        let mut her = watched();
        her.hold(true);
        walk(&mut her, 2.0);
        assert_eq!(her.body.gaze(), [0.0; 2]);
        her.hold(false);
        walk(&mut her, 0.1);
        assert!(her.body.gaze()[0] > 0.1);
    }

    #[test]
    fn she_does_not_watch_lying_down() {
        let mut her = watched();
        her.pose("lie");
        walk(&mut her, 6.0);
        assert_eq!((her.body.posture(), her.body.gaze()), ("lie", [0.0; 2]));
    }
}
