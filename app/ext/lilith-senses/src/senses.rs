//! 把画面和声音变成一件件事：看完了一段、能不能插话、突然的巨响、画面整个换了。

use std::{
    error::Error,
    path::Path,
    sync::{
        Arc,
        mpsc::{Receiver, Sender, channel},
    },
    thread,
};

use serde::Serialize;

use crate::{
    hearing::Hearing,
    picture::{Frame, Glimpse, NEW_VIEW, Picture, Scaler, Views},
    reader::{Gate, Reader},
    segments::{Reason, Segment, Segmenter},
    text::{Line, Tracker},
};

/// 每隔多久留一眼给模型看（秒）。
const LOOK: f64 = 1.0;
/// 和上一段结束时比变了这么多，算整个画面换了；人物换了表情、弹出对话框都到不了。
const NEW_SCENE: f32 = 0.6;

/// 一帧画面，和到这一帧为止新听到的声音。
pub struct Moment {
    /// 从开始看算起（秒）。
    pub now: f64,
    pub frame: Arc<Frame>,
    pub heard: Vec<i16>,
    /// 滑块和压低把声音改了多少分贝，静音时为 `None`。
    pub gain: Option<f64>,
}

/// 客户端的要求。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Order {
    /// 把现在的画面留着：对方点进了输入框，他多半是看到了什么才点的。
    Keep,
    /// 对方开口了，马上切一段；`since` 是还要带上刚才留着的画面，没变时不带。
    Ask { since: bool },
}

/// 发生的一件事，时间都从开始看算起（秒）。
#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Segment {
        index: u32,
        start: f64,
        end: f64,
        reason: Reason,
        /// 没有画面时为 `null`。
        picture: Option<Picture>,
        /// 对方点进输入框时的画面。
        before: Option<Picture>,
        /// 屏幕上新出现的字，按先后。
        texts: Vec<String>,
    },
    /// 现在能不能插话，变了才说。
    Opening { open: bool },
    /// 突然的巨响。
    Burst,
    /// 画面和上一段结束时已经完全不一样，对着那一段想说的话不合适了。
    Scene,
}

type Read = Result<Vec<Line>, Box<dyn Error + Send + Sync>>;

/// 见本模块说明。
pub struct Senses<Tell: FnMut(Event)> {
    tell: Tell,
    scaler: Scaler,
    /// 认字在单独的线程里，一次一帧：交过去的画面，和认出来的。
    pages: Sender<Arc<Frame>>,
    lines: Receiver<Read>,
    /// 正在认的那一帧是什么时候的。
    reading: Option<f64>,
    /// 每次都等认完再往下看，快放录像时结果才每次一样；否则边看边认。
    patient: bool,
    gate: Gate,
    tracker: Tracker,
    segmenter: Segmenter,
    hearing: Hearing,
    views: Views,
    looked_at: Option<f64>,
    opening: bool,
    last: Option<(f64, Arc<Frame>, Glimpse)>,
    /// 上一段结束时的画面，换了场景之后为 `None`。
    shown: Option<Glimpse>,
    kept: Option<(Picture, Glimpse)>,
}

impl<Tell: FnMut(Event)> Senses<Tell> {
    /// `models` 是认字的模型在哪个目录。
    pub fn open(models: &Path, patient: bool, tell: Tell) -> Self {
        let (pages, waiting) = channel::<Arc<Frame>>();
        let (done, lines) = channel();
        let models = models.to_owned();
        thread::spawn(move || {
            let mut reader = Reader::open(&models);
            for page in waiting {
                let read = match &mut reader {
                    Ok(reader) => reader.read(&page),
                    Err(error) => Err(error.to_string().into()),
                };
                if done.send(read).is_err() {
                    break;
                }
            }
        });
        Self {
            tell,
            scaler: Scaler::default(),
            pages,
            lines,
            reading: None,
            patient,
            gate: Gate::default(),
            tracker: Tracker::default(),
            segmenter: Segmenter::default(),
            hearing: Hearing::default(),
            views: Views::default(),
            looked_at: None,
            opening: false,
            last: None,
            shown: None,
            kept: None,
        }
    }

    /// 看一眼，`orders` 是客户端新提的要求。
    pub fn take(
        &mut self,
        moment: Moment,
        orders: &[Order],
    ) -> Result<(), Box<dyn Error + Send + Sync>> {
        let Moment {
            now,
            frame,
            heard,
            gain,
        } = moment;
        let small = Glimpse::of(&frame, &mut self.scaler)?;
        self.last = Some((now, frame.clone(), small.clone()));
        if self.hearing.add(now, &heard, gain) {
            self.segmenter.burst(now);
            (self.tell)(Event::Burst);
        }
        if (self.shown.as_ref()).is_some_and(|shown| shown.changed(&small) >= NEW_SCENE) {
            self.shown = None;
            (self.tell)(Event::Scene);
        }
        if self.looked_at.is_none_or(|at| now - at >= LOOK - 0.05) {
            self.looked_at = Some(now);
            self.views.add(&frame, &small, &mut self.scaler)?;
        }
        self.collect(false)?;
        if self.reading.is_none() && self.gate.wants(now, &small) {
            self.pages.send(frame.clone())?;
            self.reading = Some(now);
            self.collect(self.patient)?;
        }
        for order in orders {
            match order {
                Order::Keep => {
                    let picture = Picture::of(&frame, &mut self.scaler)?;
                    self.kept = Some((picture, small.clone()));
                }
                Order::Ask { since } => {
                    let kept = self.kept.take().filter(|_| *since);
                    let before = kept.filter(|(_, then)| then.changed(&small) >= NEW_VIEW);
                    let segment = self.segmenter.cut_for(now, Reason::Asked);
                    self.views = Views::default();
                    let picture = Picture::of(&frame, &mut self.scaler)?;
                    self.told(segment, Some(picture), before.map(|(picture, _)| picture));
                }
            }
        }
        if let Some(segment) = self.segmenter.cut(now) {
            self.cut(segment)?;
        }
        let open = !self.tracker.typing(now) && self.hearing.quiet(now) != Some(false);
        if open != self.opening {
            self.opening = open;
            (self.tell)(Event::Opening { open });
        }
        Ok(())
    }

    /// 游戏结束，交出剩下的。
    pub fn finish(mut self) -> Result<(), Box<dyn Error + Send + Sync>> {
        self.collect(true)?;
        self.segmenter.told(self.tracker.finish());
        let Some((now, ..)) = self.last else {
            return Ok(());
        };
        let segment = self.segmenter.cut_for(now, Reason::End);
        self.cut(segment)
    }

    /// 认完了就记下。
    fn collect(&mut self, wait: bool) -> Result<(), Box<dyn Error + Send + Sync>> {
        let Some(at) = self.reading else {
            return Ok(());
        };
        let read = if wait {
            self.lines.recv()?
        } else {
            match self.lines.try_recv() {
                Ok(read) => read,
                Err(_) => return Ok(()),
            }
        };
        self.reading = None;
        self.segmenter.told(self.tracker.update(at, read?));
        Ok(())
    }

    /// 切出了一段：最后一格总是切的那一刻的样子。
    fn cut(&mut self, segment: Segment) -> Result<(), Box<dyn Error + Send + Sync>> {
        let (now, frame, small) = self.last.as_ref().expect("看过才切得出来");
        if self.looked_at != Some(*now) {
            self.views.add(frame, small, &mut self.scaler)?;
        }
        let picture = self.views.take(frame, &mut self.scaler)?;
        self.told(segment, picture, None);
        Ok(())
    }

    fn told(&mut self, segment: Segment, picture: Option<Picture>, before: Option<Picture>) {
        self.shown = self.last.as_ref().map(|(_, _, small)| small.clone());
        let round = |time: f64| (time * 100.0).round() / 100.0;
        (self.tell)(Event::Segment {
            index: segment.index,
            start: round(segment.start),
            end: round(segment.end),
            reason: segment.reason,
            picture,
            before,
            texts: segment.texts.into_iter().map(|one| one.text).collect(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn moment(now: f64, color: u8) -> Moment {
        Moment {
            now,
            frame: Arc::new(Frame {
                width: 64,
                height: 36,
                pixels: vec![color; 64 * 36 * 4],
            }),
            heard: Vec::new(),
            gain: Some(0.0),
        }
    }

    /// 没有模型也看得见画面，只是认字会出错，所以这里不等认字的结果。
    fn watch(steps: &[(f64, u8, &[Order])]) -> Vec<String> {
        let mut told = Vec::new();
        let mut senses = Senses::open(Path::new("/nowhere"), false, |event| {
            told.push(match event {
                Event::Segment {
                    reason,
                    picture,
                    before,
                    ..
                } => format!(
                    "{reason:?} {} {}",
                    picture.map_or(0, |one| one.views),
                    before.is_some()
                ),
                Event::Opening { open } => format!("open {open}"),
                other => format!("{other:?}"),
            });
        });
        senses.reading = Some(0.0);
        for (now, color, orders) in steps {
            // 认字一直没有回音
            let (_, silent) = channel();
            senses.lines = silent;
            senses.take(moment(*now, *color), orders).unwrap();
        }
        drop(senses);
        told
    }

    #[test]
    fn being_asked_cuts_at_once_and_brings_the_picture_from_before_only_if_it_changed() {
        let ask = Order::Ask { since: true };
        assert_eq!(
            watch(&[(0.0, 10, &[Order::Keep]), (0.2, 10, &[ask])]),
            ["open true", "Asked 1 false"]
        );
        assert_eq!(
            watch(&[
                (0.0, 10, &[Order::Keep]),
                (0.2, 200, &[ask]),
                (0.4, 0, &[ask])
            ]),
            ["open true", "Asked 1 true", "Scene", "Asked 1 false"]
        );
        assert_eq!(
            watch(&[
                (0.0, 10, &[Order::Keep]),
                (0.2, 200, &[Order::Ask { since: false }])
            ]),
            ["open true", "Asked 1 false"]
        );
    }
}
