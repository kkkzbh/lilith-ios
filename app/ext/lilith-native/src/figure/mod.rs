//! 会动的她，用系统的绘图接口在单独的线程里画，不占界面。动作在装皮肤时已经逐帧算好，这里只管混合和画：头像是
//! [`FigureView`]，站在桌面上的是 [`DesktopView`]。

mod body;
mod data;
mod desktop;
mod paint;
mod portrait;
#[cfg(test)]
mod sample;
mod swing;

use std::time::Duration;

use nsh_core::JsonValue;
use nsh_gpu::{GpuFrame, GpuRenderer, wgpu};
use serde::Deserialize;

use data::Figure;
use desktop::{Desktop, Event, Said};
use paint::{Camera, Painter, cleared, framed};
use portrait::{Look, Portrait};

/// 停了一阵再接着画时，最多往前走这么久（秒）。
const LONGEST_STEP: f64 = 0.1;

/// 对方看到的头像。屏幕每刷新一次就画一帧，只在呼吸、对方在用别的窗口时也一样：动作按每秒 30 格存着，两格之间现补，
/// 画得越密越顺。窗口看不见、屏幕关了时系统不再要新的一帧，她也就停下。属性：
///
/// - `src`：动作文件在本机的地址；
/// - `mood`：一直保持的样子；
/// - `react`：做一次反应，`{ face?, act? }`，每次给一个新的；
/// - `look`：看向一处，`[右, 上]`，看正前方时没有；
/// - `talking`：在动嘴；
/// - `trinkets`：戴着的配饰；
/// - `playing`：要不要动，停下时留在这一帧；
/// - `faded`：没有颜色。
///
/// 画出第一帧时发 `ready`，画不了时发 `failed`，带上原因 `message`。
#[derive(Default)]
pub struct FigureView {
    src: Option<String>,
    mood: Option<String>,
    react: Option<Look>,
    look: Option<[f64; 2]>,
    talking: bool,
    trinkets: Vec<String>,
    /// 配饰已经照 `trinkets` 戴好了。
    worn: bool,
    playing: bool,
    faded: bool,
    /// 读好的她；读不出来时为 `None`，不再试。
    scene: Option<(Portrait, Painter)>,
    clock: Clock,
}

impl GpuRenderer for FigureView {
    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        match name {
            "src" => self.src = read(value),
            "mood" => self.mood = read(value),
            "react" => self.react = read(value),
            "look" => self.look = read(value),
            "talking" => self.talking = read(value).unwrap_or_default(),
            "trinkets" => {
                self.trinkets = read(value).unwrap_or_default();
                self.worn = false;
            }
            "playing" => self.playing = read(value).unwrap_or_default(),
            "faded" => self.faded = read(value).unwrap_or_default(),
            _ => {}
        }
    }

    fn animating(&self) -> bool {
        self.playing && self.scene.is_some()
    }

    fn render(&mut self, frame: &mut GpuFrame<'_>) {
        if let Some(src) = self.src.take() {
            let scene = open(&src).and_then(|(figure, picture)| {
                let portrait = Portrait::new(figure, seed())?;
                let painter = Painter::new(
                    frame,
                    &portrait.body.figure,
                    &picture,
                    Some(&portrait.manners),
                )?;
                Ok((portrait, painter))
            });
            match scene {
                Ok(scene) => {
                    self.scene = Some(scene);
                    self.worn = false;
                    frame.emit("ready", JsonValue::Null);
                }
                Err(message) => frame.emit("failed", serde_json::json!({ "message": message })),
            }
        }
        let Some((her, painter)) = &mut self.scene else {
            return blank(frame);
        };
        if !std::mem::replace(&mut self.worn, true) {
            her.wear(&self.trinkets);
        }
        // 动作文件里没有的样子不影响别的
        if let Some(mood) = self.mood.take() {
            let _ = her.feel(&mood);
        }
        if let Some(look) = self.react.take() {
            her.react(&look);
        }
        her.look(self.look);
        her.talk(self.talking);
        let seconds = self.clock.tick(frame.time(), self.playing);
        if self.playing {
            her.advance(seconds);
        }
        let camera = framed(her.disc(), [frame.width(), frame.height()]);
        painter.paint(frame, &her.body, camera, self.faded, 1.0);
    }
}

/// 站在桌面上的她。位置都用逻辑像素，相对她的脚下，右和下为正。属性：
///
/// - `src`：动作文件在本机的地址；
/// - `foot`：她的脚下在画面的哪里，没有时先不画；`size`：平时那么高的几倍；
/// - `posture`：什么姿势；`arrived`：她看不见了以后，窗口挪好了，每次给一个更大的数；
/// - `trinkets`：戴着的配饰；`mood`：心情；`music`：有音乐在放；
/// - `said`：正在说的话 `{ id, length?, face?, act? }`，没在说时没有；`sounding`：声音还在响；
///   `pausing`：说完了一句，下一句还没开口；
/// - `held`：拎在手里；`rubbing`：正在摸头；
/// - `act`：做一个动作，`{ name }`，每次给一个新的；`poked`、`noticed`：被点了、鼠标停在身上，每次给一个更大的数。
///
/// 拎着走时头发跟着窗口飘，平时眼睛跟着鼠标：窗口在桌面的哪里由系统说，鼠标在哪见 [`crate::desk`]，都不经过界面。
///
/// 读好时发 `ready`，带上她每种姿势占哪些地方（[`desktop::Ready`]）；换好一种姿势发 `posed`，看不见了、等着挪窗口时
/// 发 `hidden`，都带上姿势的名字 `posture`；画不了时发 `failed`，带上原因 `message`。
pub struct DesktopView {
    src: Option<String>,
    foot: Option<[f64; 2]>,
    size: f64,
    /// 上一帧这块画面在桌面的哪里。
    was_at: Option<[f64; 2]>,
    posture: Option<String>,
    arrived: bool,
    trinkets: Option<Vec<String>>,
    mood: Option<String>,
    music: bool,
    said: Option<Said>,
    sounding: bool,
    pausing: bool,
    held: bool,
    cramped: bool,
    rubbing: bool,
    act: Option<Act>,
    poked: bool,
    noticed: bool,
    scene: Option<(Desktop, Painter)>,
    clock: Clock,
}

#[derive(Deserialize)]
struct Act {
    name: String,
}

impl Default for DesktopView {
    fn default() -> Self {
        Self {
            src: None,
            foot: None,
            size: 1.0,
            was_at: None,
            posture: None,
            arrived: false,
            trinkets: None,
            mood: None,
            music: false,
            said: None,
            sounding: false,
            pausing: false,
            held: false,
            cramped: false,
            rubbing: false,
            act: None,
            poked: false,
            noticed: false,
            scene: None,
            clock: Clock::default(),
        }
    }
}

impl GpuRenderer for DesktopView {
    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        let counted = || read::<f64>(value).is_some_and(|count| count > 0.0);
        match name {
            "src" => self.src = read(value),
            "foot" => self.foot = read(value),
            "size" => self.size = read(value).unwrap_or(1.0),
            "posture" => self.posture = read(value),
            "arrived" => self.arrived = counted(),
            "trinkets" => self.trinkets = Some(read(value).unwrap_or_default()),
            "mood" => self.mood = read(value),
            "music" => self.music = read(value).unwrap_or_default(),
            "said" => self.said = read(value),
            "sounding" => self.sounding = read(value).unwrap_or_default(),
            "pausing" => self.pausing = read(value).unwrap_or_default(),
            "held" => self.held = read(value).unwrap_or_default(),
            "cramped" => self.cramped = read(value).unwrap_or_default(),
            "rubbing" => self.rubbing = read(value).unwrap_or_default(),
            "act" => self.act = read(value),
            "poked" => self.poked = counted(),
            "noticed" => self.noticed = counted(),
            _ => {}
        }
    }

    fn animating(&self) -> bool {
        self.scene.is_some()
    }

    fn render(&mut self, frame: &mut GpuFrame<'_>) {
        if let Some(src) = self.src.take() {
            let scene = open(&src).and_then(|(figure, picture)| {
                // 新换的皮肤不一定有她正做着的姿势
                let posture = self.posture.as_deref();
                let posture = posture.filter(|name| figure.has(name, None));
                let her = Desktop::new(figure, posture.unwrap_or("stand"), seed())?;
                let painter = Painter::new(frame, &her.body.figure, &picture, None)?;
                Ok((her, painter))
            });
            match scene {
                Ok(scene) => {
                    let ready = serde_json::to_value(scene.0.ready()).unwrap_or_default();
                    self.scene = Some(scene);
                    frame.emit("ready", ready);
                }
                Err(message) => frame.emit("failed", serde_json::json!({ "message": message })),
            }
        }
        let (Some((her, painter)), Some(foot)) = (&mut self.scene, self.foot) else {
            return blank(frame);
        };
        // 逻辑像素换成骨骼坐标，那里上为正
        let unit = her.scale() * self.size;
        let spot = |[x, y]: [f64; 2]| [x / unit, -y / unit];
        if let Some(trinkets) = self.trinkets.take() {
            her.body.wear(&trinkets);
        }
        her.hold(self.held);
        her.cramped = self.cramped;
        if let Some(posture) = &self.posture {
            her.pose(posture);
        }
        if std::mem::take(&mut self.arrived) {
            her.arrived();
        }
        if let Some(mood) = self.mood.take() {
            her.feel(&mood);
        }
        her.music = self.music;
        her.sounding = self.sounding;
        her.pausing = self.pausing;
        her.say(self.said.clone());
        her.rub(self.rubbing);
        let at = frame
            .screen_position()
            .map(|at| [at.x.0, at.y.0].map(f64::from));
        let apart = |[x, y]: [f64; 2], from: [f64; 2]| [x - from[0], y - from[1]];
        let cursor = crate::desk::cursor()
            .zip(at)
            .map(|(cursor, at)| apart(apart(cursor, at), foot));
        her.look(cursor.map(spot));
        if let Some(act) = self.act.take() {
            her.act(&act.name);
        }
        if std::mem::take(&mut self.poked) {
            her.poke();
        }
        if std::mem::take(&mut self.noticed) {
            her.notice();
        }
        // 看的是脚下在桌面上挪了多少：窗口换大小时左上角也会动，她没动
        let stands = at.map(|at| std::array::from_fn(|side| at[side] + foot[side]));
        let moved = self
            .was_at
            .zip(stands)
            .map_or([0.0; 2], |(was, now)| spot(apart(now, was)));
        self.was_at = stands;
        let seconds = self.clock.tick(frame.time(), true);
        her.advance(seconds, moved.map(|side| side as f32));
        for event in her.events.drain(..) {
            let (name, posture) = match event {
                Event::Posed(posture) => ("posed", posture),
                Event::Hidden(posture) => ("hidden", posture),
            };
            frame.emit(name, serde_json::json!({ "posture": posture }));
        }
        let scale = f64::from(frame.scale());
        let camera = Camera {
            // 落在整像素上，画面才不会发虚
            origin: foot.map(|side| (side * scale).round() as f32),
            unit: (unit * scale) as f32,
        };
        painter.paint(frame, &her.body, camera, false, her.opacity);
    }
}

/// 上一帧是什么时候画的。
#[derive(Default)]
struct Clock(Option<Duration>);

impl Clock {
    /// 从上一帧过了多久（秒）；`on` 为假时停下。
    fn tick(&mut self, now: Duration, on: bool) -> f64 {
        let since = self.0.map_or(Duration::ZERO, |at| now.saturating_sub(at));
        self.0 = on.then_some(now);
        since.as_secs_f64().min(LONGEST_STEP)
    }
}

fn open(src: &str) -> Result<(Figure, data::Picture), String> {
    #[cfg(target_arch = "wasm32")]
    let content = crate::files::content(src).ok_or("还没下载好")?;
    #[cfg(not(target_arch = "wasm32"))]
    let content = std::fs::read(src.strip_prefix("file://").unwrap_or(src))
        .map_err(|error| error.to_string())?;
    let figure = Figure::read(&content)?;
    let picture = figure.picture()?;
    Ok((figure, picture))
}

fn blank(frame: &mut GpuFrame<'_>) {
    let target = frame.target().clone();
    frame
        .encoder()
        .begin_render_pass(&wgpu::RenderPassDescriptor {
            color_attachments: &[Some(cleared(&target))],
            ..Default::default()
        });
}

fn seed() -> u64 {
    nsh_core::time::unix_ms() as u64
}

fn read<T: for<'a> Deserialize<'a>>(value: Option<&JsonValue>) -> Option<T> {
    value.and_then(|value| T::deserialize(value).ok())
}
