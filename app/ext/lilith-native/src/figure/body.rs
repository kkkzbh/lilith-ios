//! 她这一刻的样子：正在放哪段动作，上面叠着什么表情、看向哪里、有没有在说话。什么时候做什么由 `portrait.rs`（头像）
//! 和 `desktop.rs`（桌面形象）定，这里只管混合。

use std::{
    collections::VecDeque,
    sync::{
        Arc,
        mpsc::{Receiver, TryRecvError, channel},
    },
};

use super::{
    data::{Carried, Clip, Figure, Part, Posture, Sight, Talk},
    swing::Swing,
};

/// 动作之间过渡多久（秒）；脸上直接换，过渡会把两张脸揉在一起。
pub const MIX: f64 = 0.2;
/// 放完停在最后一帧的动作，后面多记了几帧，见 `figure.mjs`。
const HOLD: usize = 8;
/// 视线从一处移到另一处大约多久（秒）。
const GLANCE: f64 = 0.18;
/// 放下以后，头发最多再当场晃多久（秒）。
const SETTLING: f64 = 4.0;

/// 正在做的动作。
struct Acting {
    clip: Arc<Clip>,
    began: f64,
    /// 动作本身多长（秒），后面接着的是平时的动作。
    seconds: f64,
    /// 放完停在最后一帧。
    stays: bool,
}

/// 接下来要做的：换成另一种姿势，和要做的动作、或者拎着时要用的骨骼。
struct Next {
    posture: Option<(String, Posture)>,
    clip: Option<Clip>,
    carried: Option<Carried>,
}

/// 正在解开的：解开要几毫秒，放在画面外做。
struct Loading {
    next: Receiver<Result<Next, String>>,
    start: Start,
}

/// 头动了一点：从什么时候起，左右、上下各动了多少。
struct Turn {
    began: f64,
    by: [f64; 2],
}

/// 拎着，或者刚放下、头发还没停稳。
struct Carrying {
    swing: Swing,
    /// 从什么时候起放下了；还拎着时没有。
    landed: Option<f64>,
}

/// 做一个动作时怎么接上。
#[derive(Clone, Copy, Default)]
pub struct Start {
    /// 放完停在最后一帧，不接平时的动作。
    pub stays: bool,
    /// 不从现在的样子过渡过去。
    pub sudden: bool,
}

pub struct Body {
    pub figure: Arc<Figure>,
    name: String,
    posture: Posture,
    /// 从开始到现在过了多少秒。
    clock: f64,
    act: Option<Acting>,
    loading: Option<Loading>,
    /// 平时的动作从什么时候算起。
    idled: f64,
    /// 换动作时每个顶点和新动作差多少，过一会儿消掉。
    leftover: Vec<[f32; 2]>,
    /// 哪些部件换动作前后都在；刚露面的直接在新的位置出现。
    stayed: Vec<bool>,
    switched: f64,
    face: Option<String>,
    blinked: f64,
    /// 正在怎么动嘴，从什么时候开始，说完一遍要不要从头再来。
    talking: Option<(Talk, f64, bool)>,
    gaze: [f64; 2],
    /// 视线还在移动。
    turning: bool,
    /// 最近转过的头，头发还没跟上的那些。
    turned: VecDeque<Turn>,
    carrying: Option<Carrying>,
    /// 每个部件（从 1 数）实际画哪一个：配饰占的位置换成戴着的那件，没戴时不画。
    worn: Vec<u16>,
    /// 每种动法用多少；没显示的部件不算。
    amounts: Vec<f32>,
    /// 每个槽显示哪个部件（从 1 数，0 是不显示）和它的颜色。
    pub held: Vec<u16>,
    pub colors: Vec<[u8; 4]>,
    /// 槽的前后次序是哪一种。
    pub order: usize,
    /// 全部部件的顶点；没显示的不算。
    pub points: Vec<[f32; 2]>,
}

impl Body {
    /// 一种姿势平时的样子，正看着前面。
    pub fn new(figure: Figure, posture: &str) -> Result<Self, String> {
        let count = figure.shape.middles.len();
        let mut body = Self {
            posture: figure.posture(posture)?,
            name: posture.to_owned(),
            clock: 0.0,
            act: None,
            loading: None,
            idled: 0.0,
            leftover: vec![[0.0; 2]; count],
            stayed: vec![false; figure.places.len()],
            switched: f64::NEG_INFINITY,
            face: None,
            blinked: f64::NEG_INFINITY,
            talking: None,
            gaze: [0.0; 2],
            turning: false,
            turned: VecDeque::new(),
            carrying: None,
            worn: Vec::new(),
            amounts: vec![0.0; figure.places.last().map_or(0, |place| place.ways.end)],
            held: vec![0; figure.header.slots],
            colors: vec![[255; 4]; figure.header.slots],
            order: 0,
            points: figure.shape.middles.clone(),
            figure: Arc::new(figure),
        };
        body.wear(&[]);
        body.pose();
        Ok(body)
    }

    pub fn clock(&self) -> f64 {
        self.clock
    }

    /// 现在是哪种姿势。
    #[cfg(test)]
    pub fn posture(&self) -> &str {
        &self.name
    }

    /// 戴上这几件配饰，别的都摘下；没戴着的地方是衣服自己的。
    pub fn wear(&mut self, trinkets: &[String]) {
        let parts = &self.figure.header.parts;
        let own = |(index, part): (usize, &Part)| {
            if part.points == 0 {
                0
            } else {
                index as u16 + 1
            }
        };
        self.worn = std::iter::once(0)
            .chain(parts.iter().enumerate().map(own))
            .collect();
        let header = &self.figure.header;
        let worn = trinkets.iter().filter_map(|name| header.trinkets.get(name));
        for swap in header.bare.iter().chain(worn.flatten()) {
            if let Some(worn) = self.worn.get_mut(usize::from(swap[0]))
                && usize::from(swap[1]) <= parts.len()
            {
                *worn = swap[1];
            }
        }
    }

    /// 换成 `posture` 这种姿势（可以就是现在的），做它的一个动作，没写动作时就是平时的样子；没有这种姿势或动作时返回
    /// false。解开以后才开始，先接着原来的样子。
    pub fn turn(&mut self, posture: &str, act: Option<&str>, start: Start) -> bool {
        if !self.figure.has(posture, act) {
            return false;
        }
        let act = act.map(str::to_owned);
        self.fetch(posture, start, move |figure, posture| {
            let clip = act.map(|act| figure.act(posture, &act)).transpose()?;
            Ok((clip, None))
        });
        true
    }

    /// 做现在这种姿势的一个动作；没有这个动作时返回 false。
    pub fn act(&mut self, name: &str, start: Start) -> bool {
        self.turn(&self.name.clone(), Some(name), start)
    }

    /// 变成 `posture` 这种姿势拎在手里：放着平时的动作，头发和衣服从这时起跟着飘。
    pub fn lift(&mut self, posture: &str) {
        if posture == self.name
            && let Some(carrying) = &mut self.carrying
        {
            carrying.landed = None;
            // 放下以后要做的还在解开，不做了
            self.loading = None;
            return;
        }
        // 换了姿势就直接换过去
        let start = Start {
            sudden: posture != self.name,
            ..Start::default()
        };
        self.fetch(posture, start, |figure, posture| {
            Ok((None, figure.carried(posture)?))
        });
    }

    fn fetch(
        &mut self,
        posture: &str,
        start: Start,
        rest: impl FnOnce(&Figure, &str) -> Result<(Option<Clip>, Option<Carried>), String>
        + Send
        + 'static,
    ) {
        let (send, next) = channel();
        let (figure, name, same) = (
            self.figure.clone(),
            posture.to_owned(),
            posture == self.name,
        );
        let work = move || {
            let read = || {
                let (clip, carried) = rest(&figure, &name)?;
                let posture = if same {
                    None
                } else {
                    Some((name.clone(), figure.posture(&name)?))
                };
                Ok(Next {
                    posture,
                    clip,
                    carried,
                })
            };
            let _ = send.send(read());
        };
        // 网页上没有别的线程，当场解开
        #[cfg(target_arch = "wasm32")]
        work();
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(work);
        self.loading = Some(Loading { next, start });
    }

    /// 在做动作，或者正要做。做完以后身体还要过渡回平时的样子，过渡完才算结束。
    pub fn acting(&self) -> bool {
        let doing = |act: &Acting| act.stays || self.clock < act.began + act.seconds + MIX;
        self.loading.is_some() || self.act.as_ref().is_some_and(doing)
    }

    /// 动作本身放完了；没在做动作时也算。
    pub fn finished(&self) -> bool {
        let over = |act: &Acting| self.clock >= act.began + act.seconds;
        self.loading.is_none() && self.act.as_ref().is_none_or(over)
    }

    /// 动作放到第几秒了；没在做动作时没有。
    pub fn acted(&self) -> Option<f64> {
        self.act.as_ref().map(|act| self.clock - act.began)
    }

    /// 从动作的另一处接着放。
    pub fn seek(&mut self, seconds: f64) {
        if let Some(act) = self.act.take() {
            let began = self.clock - seconds;
            self.change(Some(Acting { began, ..act }), false);
        }
    }

    /// 叠上一种表情；没有时是动作自己的脸。
    pub fn face(&mut self, face: Option<&str>) {
        self.face = face.map(str::to_owned);
    }

    /// 这种姿势脸上能不能换样子。
    pub fn blinks(&self) -> bool {
        self.posture.blink.is_some()
    }

    /// 要做的还在解开。
    pub fn loading(&self) -> bool {
        self.loading.is_some()
    }

    /// 眨一次眼，返回要多久（秒）。
    pub fn blink(&mut self) -> f64 {
        self.blinked = self.clock;
        let frames = self.posture.blink.as_ref().map_or(0, |blink| blink.frames);
        frames as f64 / self.figure.header.blink_rate
    }

    /// 不眨了，睁着眼。
    pub fn wide(&mut self) {
        self.blinked = f64::NEG_INFINITY;
    }

    /// 动嘴，`again` 时一遍完了接着动；没有这种动法或者为 `None` 时闭上。
    pub fn talk(&mut self, how: Option<(&str, bool)>) {
        let talk = how.and_then(|(name, again)| {
            Some((self.posture.talks.get(name)?.clone(), self.clock, again))
        });
        self.talking = talk;
    }

    /// 嘴还在动。
    pub fn talking(&self) -> bool {
        let rate = self.figure.header.rate;
        let moves = |(talk, since, again): &(Talk, f64, bool)| {
            *again || (self.clock - since) * rate < talk.parts.len() as f64
        };
        self.talking.as_ref().is_some_and(moves)
    }

    /// 这种姿势说话时嘴能怎么动。
    pub fn talks(&self) -> impl Iterator<Item = &str> {
        self.posture.talks.keys().map(String::as_str)
    }

    /// 眼睛能看多远；这种姿势不跟着看时没有。
    pub fn sight(&self) -> Option<&Sight> {
        self.posture.gaze.as_ref().map(|(sight, ..)| sight)
    }

    pub fn gaze(&self) -> [f64; 2] {
        self.gaze
    }

    /// 视线往 `to` 移，走了 `seconds`；`by` 是最晚什么时候要到，没有时照平时的快慢。
    pub fn glance(&mut self, to: [f64; 2], by: Option<f64>, seconds: f64) {
        let left = by.map(|by| (by - self.clock).max(0.0));
        let step = match left {
            None => (seconds / GLANCE).min(1.0),
            Some(left) => seconds / (left + seconds).max(f64::MIN_POSITIVE),
        };
        self.turning = (to[0] - self.gaze[0]).hypot(to[1] - self.gaze[1]) > 0.01;
        let before = self.gaze;
        self.gaze = if left == Some(0.0) || (!self.turning && to == [0.0; 2]) {
            [0.0; 2]
        } else {
            std::array::from_fn(|side| before[side] + (to[side] - before[side]) * step)
        };
        let by = std::array::from_fn(|side| self.gaze[side] - before[side]);
        if by != [0.0; 2] && self.turning {
            let began = self.clock - seconds;
            self.turned.push_back(Turn { began, by });
        }
    }

    /// 放下；头发自己晃到停。
    pub fn land(&mut self) {
        if let Some(carrying) = &mut self.carrying {
            carrying.landed = Some(self.clock);
        }
    }

    /// 往前走一段时间，这期间她整个挪了 `shift`（骨骼坐标）。之后要再 [`Self::pose`]。
    pub fn advance(&mut self, seconds: f64, shift: [f32; 2]) {
        self.clock += seconds;
        self.load();
        if let Some(act) = &self.act
            && !act.stays
        {
            // 后面接着的一遍平时的动作也放完了，从头接上
            let length = act.clip.frames as f64 / self.figure.header.rate;
            let over = act.began + length;
            if self.clock >= over {
                self.idled = over;
                self.change(None, false);
            }
        }
        let settled = |carrying: &Carrying| {
            carrying.landed.is_some_and(|at| {
                let since = self.clock - at;
                since >= SETTLING || (since >= MIX && carrying.swing.settled())
            })
        };
        if self.carrying.as_ref().is_some_and(settled) {
            // 停稳了，换回事先算好的样子
            self.change(None, false);
        }
        self.carry(seconds as f32, shift);
        if let Some((_, _, sway)) = &self.posture.gaze {
            let lasts = sway.frames as f64 / self.figure.header.rate;
            let over = |turn: &Turn| self.clock - turn.began >= lasts;
            while self.turned.front().is_some_and(over) {
                self.turned.pop_front();
            }
        }
    }

    /// 等正在解开的解开。
    #[cfg(test)]
    pub fn wait(&mut self) {
        if let Some(loading) = &mut self.loading {
            let (send, next) = channel();
            let _ = send.send(loading.next.recv().expect("解开的线程没了"));
            loading.next = next;
        }
    }

    /// 解开了就开始做。读不出来就少做一次。
    fn load(&mut self) {
        let next = match self.loading.as_ref().map(|loading| loading.next.try_recv()) {
            None | Some(Err(TryRecvError::Empty)) => return,
            Some(Ok(next)) => next,
            Some(Err(TryRecvError::Disconnected)) => Err("解开动作时出错".into()),
        };
        let Some(Loading { start, .. }) = self.loading.take() else {
            return;
        };
        let Next {
            posture,
            clip,
            carried,
        } = match next {
            Ok(next) => next,
            Err(message) => return log::warn!("lilith: 动作读不出来：{message}"),
        };
        if posture.is_some() || self.act.is_some() {
            self.idled = self.clock;
        }
        if let Some((name, posture)) = posture {
            (self.name, self.posture) = (name, posture);
            self.turned.clear();
            self.gaze = [0.0; 2];
        }
        let acting = clip.map(|clip| {
            let tail = if start.stays {
                HOLD
            } else {
                self.posture.idle.frames
            };
            Acting {
                seconds: clip.frames.saturating_sub(tail) as f64 / self.figure.header.rate,
                clip: Arc::new(clip),
                began: self.clock,
                stays: start.stays,
            }
        });
        let places = &self.figure.places;
        let carrying = carried.map(|carried| Carrying {
            swing: Swing::new(carried, places.len(), |part| places[part].points.len()),
            landed: None,
        });
        self.start(acting, carrying, start.sudden);
    }

    /// 换成一个动作，没有时是平时的动作；`sudden` 时不过渡。
    fn change(&mut self, to: Option<Acting>, sudden: bool) {
        self.start(to, None, sudden);
    }

    fn start(&mut self, to: Option<Acting>, carrying: Option<Carrying>, sudden: bool) {
        self.act = to;
        self.carrying = carrying;
        // 弹簧从现在的样子开始
        self.carry(0.0, [0.0; 2]);
        self.switched = f64::NEG_INFINITY;
        if !sudden {
            self.remember();
        }
    }

    /// 记下现在画着的样子和刚换成的差多少。
    fn remember(&mut self) {
        let before = (self.points.clone(), self.held.clone());
        self.pose();
        self.switched = self.clock;
        self.stayed.fill(false);
        for (&was, &is) in before.1.iter().zip(&self.held) {
            if was == 0 || was != is {
                continue;
            }
            let part = usize::from(is) - 1;
            self.stayed[part] = true;
            for point in self.figure.places[part].points.clone() {
                let [was, is] = [before.0[point], self.points[point]];
                self.leftover[point] = [was[0] - is[0], was[1] - is[1]];
            }
        }
        self.points = before.0;
        self.held = before.1;
    }

    fn carry(&mut self, seconds: f32, shift: [f32; 2]) {
        let (_, frames, share) = self.playing();
        if let Some(Carrying { swing, .. }) = &mut self.carrying {
            swing.advance(frames, share, seconds, shift);
        }
    }

    /// 正在放哪一段，在哪两帧之间的什么位置。
    fn playing(&self) -> (Arc<Clip>, [usize; 2], f32) {
        let rate = self.figure.header.rate;
        match &self.act {
            Some(act) => {
                let at = ((self.clock - act.began) * rate).max(0.0);
                let last = act.clip.frames - 1;
                let frame = (at as usize).min(last);
                (
                    act.clip.clone(),
                    [frame, (frame + 1).min(last)],
                    at.fract() as f32,
                )
            }
            None => {
                let idle = &self.posture.idle;
                let at = ((self.clock - self.idled) * rate).rem_euclid(idle.frames as f64);
                let frame = (at as usize).min(idle.frames - 1);
                (
                    idle.clone(),
                    [frame, (frame + 1) % idle.frames],
                    at.fract() as f32,
                )
            }
        }
    }

    /// 算出每个部件显示什么、在哪里。
    pub fn pose(&mut self) {
        let (clip, frames, share) = self.playing();
        self.held.fill(0);
        for (slot, part, color) in clip.seen(frames[0]) {
            self.held[slot] = self.worn[usize::from(part)];
            self.colors[slot] = color;
        }
        self.order = clip.order(frames[0]);
        let face = self
            .face
            .as_ref()
            .and_then(|face| self.posture.faces.get(face));
        for &(slot, part) in face.into_iter().flatten() {
            self.held[slot] = part;
            self.colors[slot] = [255; 4];
        }
        if let Some((talk, since, again)) = &self.talking
            && self.held[talk.slot] != 0
        {
            let at = ((self.clock - since) * self.figure.header.rate) as usize;
            if *again || at < talk.parts.len() {
                self.held[talk.slot] = talk.parts[at % talk.parts.len()];
            }
        }

        for held in self.held.iter_mut().filter(|held| **held > 0) {
            let part = usize::from(*held) - 1;
            let place = &self.figure.places[part];
            let amounts = &mut self.amounts[place.ways.clone()];
            let swing = self.carrying.as_ref().map(|carrying| &carrying.swing);
            if swing.is_some_and(|swing| swing.place(part, &mut self.points[place.points.clone()]))
            {
                amounts.fill(0.0);
            } else if !clip.amounts(part, frames, share, amounts) {
                *held = 0;
            }
        }
        self.look();
        self.lids();

        let left = (1.0 - (self.clock - self.switched) / MIX) as f32;
        for &held in self.held.iter().filter(|&&held| held > 0) {
            let part = usize::from(held) - 1;
            let place = &self.figure.places[part];
            let (amounts, points) = (
                &self.amounts[place.ways.clone()],
                &mut self.points[place.points.clone()],
            );
            if self
                .carrying
                .as_ref()
                .is_none_or(|carrying| !carrying.swing.has(part))
            {
                points.copy_from_slice(&self.figure.shape.middles[place.points.clone()]);
            }
            self.figure.shape.shift(place, amounts, points);
            if left > 0.0 && self.stayed[part] {
                for (point, by) in points.iter_mut().zip(&self.leftover[place.points.clone()]) {
                    point[0] += by[0] * left;
                    point[1] += by[1] * left;
                }
            }
        }
    }

    /// 转着头，和转过头、头发还没跟上时，每种动法要加多少。
    fn look(&mut self) {
        let Some((_, gaze, sway)) = &self.posture.gaze else {
            return;
        };
        if self.gaze != [0.0; 2] {
            gaze.add(&corners(self.gaze, gaze.side), |way, more| {
                self.amounts[way] += more
            });
        }
        if self.turned.is_empty() {
            return;
        }
        // 每个方向各帧用多少，先合起来，再去乘每种动法
        let mut shares = vec![0.0; 4 * sway.frames];
        for Turn { began, by } in &self.turned {
            // 第一帧是转过去以后过了一帧
            let at = (self.clock - began) * self.figure.header.rate - 1.0;
            let at = at.clamp(0.0, (sway.frames - 1) as f64);
            let (frame, share) = (at as usize, at.fract());
            let next = (frame + 1).min(sway.frames - 1);
            for (side, &by) in by.iter().enumerate() {
                let row = (side * 2 + usize::from(by > 0.0)) * sway.frames;
                shares[row + frame] += (by.abs() * (1.0 - share)) as f32;
                shares[row + next] += (by.abs() * share) as f32;
            }
        }
        let shares: Vec<_> = shares
            .into_iter()
            .enumerate()
            .filter(|(_, share)| *share != 0.0)
            .collect();
        sway.add(&shares, |way, more| self.amounts[way] += more);
    }

    /// 眨着眼时，每种动法要加多少。
    fn lids(&mut self) {
        let Some(blink) = &self.posture.blink else {
            return;
        };
        let at = (self.clock - self.blinked) * self.figure.header.blink_rate;
        if !(0.0..(blink.frames - 1) as f64).contains(&at) {
            return;
        }
        let (frame, share) = (at as usize, at.fract() as f32);
        let shares: Vec<_> = corners(self.gaze, blink.side)
            .iter()
            .flat_map(|&(corner, weight)| {
                let from = corner * blink.frames + frame;
                [(from, weight * (1.0 - share)), (from + 1, weight * share)]
            })
            .collect();
        blink.add(&shares, |way, more| self.amounts[way] += more);
    }
}

/// 看向 `gaze` 时，在一个 `side` × `side` 的格子上取哪四处、各占多少。
fn corners(gaze: [f64; 2], side: usize) -> [(usize, f32); 4] {
    let [x, y] = gaze.map(|at| {
        let at = (at + 1.0) / 2.0 * (side - 1) as f64;
        let cell = (at as usize).min(side - 2);
        (cell, (at - cell as f64) as f32)
    });
    [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(right, up)| {
        let share = |far: usize, at: f32| if far == 1 { at } else { 1.0 - at };
        (
            (y.0 + up) * side + x.0 + right,
            share(right, x.1) * share(up, y.1),
        )
    })
}

/// 随机数，只用来错开眨眼和小动作。
pub struct Chance(u64);

impl Chance {
    pub fn new(seed: u64) -> Self {
        Self(seed | 1)
    }

    pub fn between(&mut self, [least, most]: [f64; 2]) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        least + (self.0 >> 11) as f64 / (1u64 << 53) as f64 * (most - least)
    }

    /// 随便挑一个。
    pub fn pick<'a, T>(&mut self, some: &'a [T]) -> Option<&'a T> {
        some.get(self.between([0.0, some.len() as f64]) as usize)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{super::sample::figure, Body};

    #[test]
    fn a_trinket_takes_the_place_of_what_she_wears_there() {
        // 她唯一的部件当作帽子占的位置：衣服在那里什么都没有
        let more = json!({ "bare": [[1, 0]], "trinkets": { "hat": [[1, 1]] } });
        let mut body = Body::new(figure(more, &[("stand", &[])]), "stand").unwrap();
        let mut held = |trinkets: &[&str]| {
            body.wear(&trinkets.iter().map(ToString::to_string).collect::<Vec<_>>());
            body.pose();
            body.held.clone()
        };
        assert_eq!(held(&[]), [0]);
        assert_eq!(held(&["hat"]), [1]);
        assert_eq!(held(&["没有的帽子"]), [0]);
    }
}
