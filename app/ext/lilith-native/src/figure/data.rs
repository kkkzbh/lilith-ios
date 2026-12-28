//! 她的动作文件，由 Bot 装皮肤时的 `figure.py` 写成：头像一份，桌面形象一份，写法一样。
//!
//! 开头是 `FIG2`、小端的 u32 长度和这么长的 JSON（[`Header`]），后面是几块压缩过的数据和一张贴图，JSON 里的
//! `[从哪里起, 压缩后多长, 原来多长]` 指的就是它们，从 JSON 之后算起。
//!
//! 一个部件是一张图贴在一片网格上。它的顶点等于平均的位置，加上几种动法各乘一个数；每一帧只记这些数。

use std::{collections::HashMap, ops::Range, sync::Arc};

use miniz_oxide::inflate::decompress_to_vec_zlib_with_limit;
use serde::{Deserialize, de::DeserializeOwned};

/// 数据在哪里：从哪里起、压缩后多长、原来多长。
type Block = [usize; 3];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Header {
    /// 动作每秒几帧。
    pub rate: f64,
    /// 眨眼每秒几帧。
    pub blink_rate: f64,
    /// 全部部件一共有几种动法。
    ways: usize,
    /// 有几个槽。
    pub slots: usize,
    orders: usize,
    pub parts: Vec<Part>,
    /// 槽的名字和编号。
    pub names: HashMap<String, usize>,
    shape: Block,
    postures: HashMap<String, PostureAt>,
    /// 配饰占的位置，不戴时各画衣服自己的哪个部件（都从 1 数）；没写的什么都不画。
    pub bare: Vec<[u16; 2]>,
    /// 每件配饰把哪些位置换成它的哪个部件（都从 1 数）。
    pub trinkets: HashMap<String, Vec<[u16; 2]>>,
    /// 要一直做下去的动作，来回重复哪一段（秒）。
    pub loops: HashMap<String, [f64; 2]>,
    picture: PictureAt,
}

#[derive(Deserialize)]
struct PictureAt {
    /// 压缩成显卡直接读的 BC7；没有大小的是 WebP。
    #[serde(default)]
    size: Option<[u32; 2]>,
    data: Block,
}

/// 一个部件：图、遮罩，或者配饰占的位置（没有顶点）。
#[derive(Deserialize)]
pub struct Part {
    pub slot: usize,
    pub points: usize,
    pub triangles: usize,
    ways: usize,
    /// 是遮罩时，从它的槽到这个槽，只画在它围起来的地方里面。
    pub mask: Option<usize>,
    #[serde(default)]
    pub blend: Blend,
}

/// 和底下已经画好的怎么叠。
#[derive(Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Blend {
    /// 盖住。
    #[default]
    Over,
    /// 只加亮：红、绿、蓝各画一份，叠起来才是本来的颜色。
    Screen,
}

#[derive(Deserialize)]
struct PostureAt {
    idle: ClipAt,
    acts: HashMap<String, ClipAt>,
    faces: HashMap<String, Vec<(usize, u16)>>,
    talks: HashMap<String, Talk>,
    blink: Option<LayerAt>,
    gaze: Option<GazeAt>,
    sway: Option<LayerAt>,
    carried: Option<CarriedAt>,
}

#[derive(Clone, Copy, Deserialize)]
struct ClipAt {
    frames: usize,
    parts: usize,
    slots: usize,
    data: Block,
}

#[derive(Deserialize)]
struct LayerAt {
    /// 横竖各分几格看过去；转头以后头发怎么晃的那几段没有。
    #[serde(default)]
    side: usize,
    frames: usize,
    ways: usize,
    data: Block,
}

#[derive(Deserialize)]
struct GazeAt {
    #[serde(flatten)]
    layer: LayerAt,
    #[serde(flatten)]
    sight: Sight,
}

#[derive(Deserialize)]
struct CarriedAt {
    frames: usize,
    bones: usize,
    steps: usize,
    springs: usize,
    moving: usize,
    parts: usize,
    pulls: usize,
    data: Block,
}

/// 说话时嘴依次换成哪些部件。
#[derive(Clone, Deserialize)]
pub struct Talk {
    pub slot: usize,
    pub parts: Vec<u16>,
}

/// 眼睛能看多远，用骨骼坐标。
#[derive(Clone, Copy, Deserialize)]
pub struct Sight {
    /// 看正前方时在哪里。
    from: [f64; 2],
    /// 看到头时在哪里：左、右、下、上的边。
    around: [f64; 4],
}

impl Sight {
    /// 看着一个点时，左右、上下各看到了几成；右和上为正。
    pub fn toward(&self, at: [f64; 2]) -> [f64; 2] {
        std::array::from_fn(|side| {
            let away = at[side] - self.from[side];
            let most = self.around[side * 2 + usize::from(away > 0.0)] - self.from[side];
            (away / most.abs()).clamp(-1.0, 1.0)
        })
    }
}

/// 部件的形状，全部部件依次排着。
pub struct Shape {
    pub middles: Vec<[f32; 2]>,
    pub uvs: Vec<[u16; 2]>,
    /// 三角形的三个角，编号从这个部件的第一个顶点数起。
    pub triangles: Vec<[u16; 3]>,
    /// 每种动法放大多少倍。
    sizes: Vec<f32>,
    /// 每种动法让这个部件的顶点各动多少。
    ways: Vec<i16>,
}

/// 一个部件的顶点、三角形、动法和位移各在哪里。
#[derive(Clone)]
pub struct Place {
    pub points: Range<usize>,
    pub triangles: Range<usize>,
    pub ways: Range<usize>,
    shifts: usize,
}

/// 一段动作。都按“哪一样”分开排，同一样的每一帧挨在一起；没用到的部件和槽不在里面。
pub struct Clip {
    pub frames: usize,
    /// 每种动法每帧用多少。
    amounts: Vec<i16>,
    /// 各个部件的第一种动法排在第几行；没用到时为 [`ABSENT`]。
    rows: Vec<u32>,
    /// 用到的槽，和它每帧显示哪个部件（从 1 数，0 是不显示）、什么颜色（红、绿、蓝、不透明度）。
    slots: Vec<u16>,
    held: Vec<u16>,
    colors: Vec<u8>,
    orders: Vec<u16>,
}

const ABSENT: u32 = u32::MAX;

/// 叠在平时的样子上面的几段：每段每帧，这几种动法各要多加多少。
pub struct Layer {
    pub side: usize,
    pub frames: usize,
    ways: Vec<u16>,
    amounts: Vec<i16>,
}

/// 拎着走时要用的骨骼，怎么摆动见 `swing.rs`。
pub struct Carried {
    /// 更新的先后：骨骼的编号，或者 `-1 - 第几根弹簧`。
    pub order: Vec<i16>,
    /// 上一级骨骼，没有时为负。
    pub parents: Vec<i16>,
    /// 不飘时每根骨骼每帧相对上一级在哪里：`[横轴 x, 纵轴 x, 横轴 y, 纵轴 y, x, y]`，一帧排完再排下一帧。
    pub places: Vec<[f32; 6]>,
    pub springs: Vec<Spring>,
    /// 平时会显示的部件（从 0 数）、它的顶点从哪里起，和每个顶点挂在哪几根骨头上。
    pub parts: Vec<u16>,
    pub pulls: Vec<Pull>,
    /// 每个顶点的第一个挂点，最后多一个收尾。
    pub starts: Vec<u32>,
}

/// 一根会飘的骨骼：多长，挪动、转动、倾斜各有几成会飘，和有多软。
pub struct Spring {
    pub bone: usize,
    pub length: f32,
    pub shift: [f32; 2],
    pub rotate: f32,
    pub shear: f32,
    pub inertia: f32,
    pub strength: f32,
    pub damping: f32,
}

/// 顶点挂在一根骨头上的什么地方，听它几成。
pub struct Pull {
    pub bone: u16,
    pub at: [f32; 2],
    pub weight: f32,
}

/// 一种姿势平时的样子，和能叠上去的。
pub struct Posture {
    pub idle: Arc<Clip>,
    /// 每个表情要换掉的槽和换成的部件（从 1 数，0 是不显示）。
    pub faces: HashMap<String, Vec<(usize, u16)>>,
    pub talks: HashMap<String, Talk>,
    pub blink: Option<Layer>,
    /// 看向左右、上下各处时要加多少，和头突然向左、向右、向下、向上转到头以后，头发怎么晃到停。头每动一点都按比例
    /// 叠上一份后者，加起来就是真的转头时头发的样子。
    pub gaze: Option<(Sight, Layer, Layer)>,
}

/// 读好的动作文件。动作用到时才解开：全部解开要几十 MB。
pub struct Figure {
    pub header: Header,
    pub shape: Shape,
    pub places: Vec<Place>,
    /// 槽的前后次序，从后往前；每帧用其中一种。
    pub orders: Vec<Vec<u16>>,
    text: Vec<u8>,
    body: Vec<u8>,
}

/// 解开的一张贴图，颜色已经乘过透明度。
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub pixels: Pixels,
}

pub enum Pixels {
    /// 每个像素四个字节：红、绿、蓝、不透明度。
    Plain(Vec<u8>),
    /// BC7：每 4×4 个像素 16 个字节，显卡直接读，占的显存是四分之一。
    Packed(Vec<u8>),
}

impl Figure {
    /// 读出文件的内容。
    pub fn read(content: &[u8]) -> Result<Self, String> {
        let rest = content
            .strip_prefix(b"FIG2")
            .ok_or("这不是动作文件，或者和这个 App 的版本对不上")?;
        let (length, rest) = rest.split_first_chunk::<4>().ok_or("动作文件不完整")?;
        let (text, body) = rest
            .split_at_checked(u32::from_le_bytes(*length) as usize)
            .ok_or("动作文件不完整")?;
        let header: Header = serde_json::from_slice(text).map_err(|error| error.to_string())?;

        let mut places = Vec::with_capacity(header.parts.len());
        let mut at = [0; 4];
        for part in &header.parts {
            let next = [part.points, part.triangles, part.ways];
            let [points, triangles, ways] = std::array::from_fn(|i| at[i]..at[i] + next[i]);
            let shifts = at[3];
            at = [
                points.end,
                triangles.end,
                ways.end,
                shifts + part.ways * part.points * 2,
            ];
            places.push(Place {
                points,
                triangles,
                ways,
                shifts,
            });
        }
        let content = open(body, header.shape)?;
        let mut content = Reader(&content);
        let shape = Shape {
            middles: content.pairs(at[0], f32::from_le_bytes)?,
            sizes: content.numbers(header.ways, f32::from_le_bytes)?,
            uvs: content.pairs(at[0], u16::from_le_bytes)?,
            triangles: content.groups(at[1], u16::from_le_bytes)?,
            ways: content.numbers(at[3], i16::from_le_bytes)?,
        };
        let orders = content.numbers(header.orders * header.slots, u16::from_le_bytes)?;
        content.end()?;
        let shown = |&(slot, part): &(usize, u16)| {
            slot < header.slots && usize::from(part) <= header.parts.len()
        };
        let right = |part: &Part| part.slot < header.slots;
        let talks = |talk: &Talk| {
            !talk.parts.is_empty() && talk.parts.iter().all(|&part| shown(&(talk.slot, part)))
        };
        // 拎着走时放的是平时的动作
        let fits = |posture: &PostureAt| {
            posture.faces.values().flatten().all(shown)
                && posture.talks.values().all(talks)
                && (posture.carried.iter()).all(|carried| carried.frames >= posture.idle.frames)
        };
        let corners = |(place, part): (&Place, &Part)| {
            let mut corners = shape.triangles[place.triangles.clone()].iter().flatten();
            corners.all(|&corner| usize::from(corner) < part.points)
        };
        if at[2] != header.ways
            || header.slots == 0
            || !header.parts.iter().all(right)
            || !header.names.values().all(|&slot| slot < header.slots)
            || !header.postures.values().all(fits)
            || !places.iter().zip(&header.parts).all(corners)
            || !orders.iter().all(|&slot| usize::from(slot) < header.slots)
        {
            return Err("动作文件里的部件对不上".into());
        }
        Ok(Self {
            shape,
            places,
            orders: orders
                .chunks_exact(header.slots)
                .map(<[u16]>::to_vec)
                .collect(),
            header,
            text: text.to_vec(),
            body: body.to_vec(),
        })
    }

    /// 文件开头里的其他内容，例如她平时怎么行动。
    pub fn manners<T: DeserializeOwned>(&self) -> Result<T, String> {
        serde_json::from_slice(&self.text).map_err(|error| error.to_string())
    }

    /// 一种姿势平时的样子。
    pub fn posture(&self, name: &str) -> Result<Posture, String> {
        let at = self.posture_at(name)?;
        let grid = |at| self.layer(at, true);
        let gaze = match (&at.gaze, &at.sway) {
            (Some(gaze), Some(sway)) => {
                Some((gaze.sight, grid(&gaze.layer)?, self.layer(sway, false)?))
            }
            _ => None,
        };
        Ok(Posture {
            idle: Arc::new(self.clip(&at.idle)?),
            faces: at.faces.clone(),
            talks: at.talks.clone(),
            blink: at.blink.as_ref().map(grid).transpose()?,
            gaze,
        })
    }

    /// 一种姿势里的一个动作，后面接着一遍平时的动作。
    pub fn act(&self, posture: &str, name: &str) -> Result<Clip, String> {
        let at = self.posture_at(posture)?.acts.get(name);
        self.clip(at.ok_or("动作文件里没有这个动作")?)
    }

    /// 有没有这种姿势，和它的这个动作。
    pub fn has(&self, posture: &str, act: Option<&str>) -> bool {
        let at = self.header.postures.get(posture);
        at.is_some_and(|at| act.is_none_or(|act| at.acts.contains_key(act)))
    }

    /// 拎着一种姿势的她走时要用的骨骼；这种姿势拎不起来时没有。
    pub fn carried(&self, posture: &str) -> Result<Option<Carried>, String> {
        let at = self.posture_at(posture)?.carried.as_ref();
        at.map(|at| read_carried(self, at, &open(&self.body, at.data)?))
            .transpose()
    }

    fn posture_at(&self, name: &str) -> Result<&PostureAt, String> {
        let at = self.header.postures.get(name);
        at.ok_or_else(|| format!("动作文件里没有 {name} 这种姿势"))
    }

    fn clip(&self, at: &ClipAt) -> Result<Clip, String> {
        if at.frames == 0 {
            return Err("动作文件里有一段空的动作".into());
        }
        let content = open(&self.body, at.data)?;
        let mut content = Reader(&content);
        let parts: Vec<u16> = content.numbers(at.parts, u16::from_le_bytes)?;
        let slots: Vec<u16> = content.numbers(at.slots, u16::from_le_bytes)?;
        let mut rows = vec![ABSENT; self.places.len()];
        let mut count = 0;
        for part in parts {
            let place = self
                .places
                .get(usize::from(part))
                .ok_or("动作文件里有一段动作对不上")?;
            rows[usize::from(part)] = count as u32;
            count += place.ways.len();
        }
        let mut amounts = joined(content.take(count * at.frames * 2)?);
        for row in amounts.chunks_exact_mut(at.frames) {
            for frame in 1..row.len() {
                row[frame] = row[frame].wrapping_add(row[frame - 1]);
            }
        }
        let clip = Clip {
            frames: at.frames,
            amounts,
            rows,
            held: unsigned(content.take(slots.len() * at.frames * 2)?),
            colors: content.take(slots.len() * at.frames * 4)?.to_vec(),
            orders: unsigned(content.take(at.frames * 2)?),
            slots,
        };
        content.end()?;
        let fits = |most: usize| move |&number: &u16| usize::from(number) < most;
        if !clip.slots.iter().all(fits(self.header.slots))
            || !clip.held.iter().all(fits(self.places.len() + 1))
            || !clip.orders.iter().all(fits(self.orders.len()))
        {
            return Err("动作文件里有一段动作对不上".into());
        }
        Ok(clip)
    }

    /// `grid` 时是看向各处的每一格，不然是转头的四个方向。
    fn layer(&self, at: &LayerAt, grid: bool) -> Result<Layer, String> {
        let content = open(&self.body, at.data)?;
        let mut content = Reader(&content);
        let ways: Vec<u16> = content.numbers(at.ways, u16::from_le_bytes)?;
        let amounts = joined(content.0);
        let runs = if grid { at.side * at.side } else { 4 };
        if at.frames == 0
            || (grid && at.side < 2)
            || amounts.len() != at.ways * runs * at.frames
            || ways.iter().any(|&way| usize::from(way) >= self.header.ways)
        {
            return Err("动作文件里的眨眼或转头不完整".into());
        }
        Ok(Layer {
            side: at.side,
            frames: at.frames,
            ways,
            amounts,
        })
    }

    /// 解开贴图。
    pub fn picture(&self) -> Result<Picture, String> {
        let PictureAt { size, data } = self.header.picture;
        if let Some([width, height]) = size {
            let blocks = open(&self.body, data)?;
            if width % 4 != 0 || height % 4 != 0 || blocks.len() != (width * height) as usize {
                return Err("贴图不完整".into());
            }
            return Ok(Picture {
                width,
                height,
                pixels: Pixels::Packed(blocks),
            });
        }
        let [at, length, _] = data;
        let content = self.body.get(at..at + length).ok_or("动作文件不完整")?;
        let mut decoder = image_webp::WebPDecoder::new(std::io::Cursor::new(content))
            .map_err(|error| error.to_string())?;
        let (width, height) = decoder.dimensions();
        let size = decoder.output_buffer_size().ok_or("贴图太大")?;
        if !decoder.has_alpha() {
            return Err("贴图没有透明的部分".into());
        }
        let mut pixels = vec![0; size];
        decoder
            .read_image(&mut pixels)
            .map_err(|error| error.to_string())?;
        Ok(Picture {
            width,
            height,
            pixels: Pixels::Plain(pixels),
        })
    }
}

impl Shape {
    /// 照 `amounts`（一个部件的每种动法各用多少）挪动它的顶点。
    pub fn shift(&self, place: &Place, amounts: &[f32], points: &mut [[f32; 2]]) {
        let shifts = &self.ways[place.shifts..][..place.ways.len() * points.len() * 2];
        let shifts = shifts.chunks_exact((points.len() * 2).max(1));
        let sizes = &self.sizes[place.ways.clone()];
        for ((amount, size), shifts) in amounts.iter().zip(sizes).zip(shifts) {
            let amount = amount * size;
            for (at, by) in points.iter_mut().zip(shifts.as_chunks::<2>().0) {
                at[0] += amount * f32::from(by[0]);
                at[1] += amount * f32::from(by[1]);
            }
        }
    }
}

impl Clip {
    /// 一个部件在第 `frame` 帧和 `next` 帧之间 `share` 处，它的每种动法用多少；这一段里没有它时返回 false。
    pub fn amounts(
        &self,
        part: usize,
        [frame, next]: [usize; 2],
        share: f32,
        into: &mut [f32],
    ) -> bool {
        let Some(row) = self.rows.get(part).filter(|&&row| row != ABSENT) else {
            return false;
        };
        let rows = self.amounts[*row as usize * self.frames..].chunks_exact(self.frames);
        for (row, amount) in rows.zip(into) {
            let from = f32::from(row[frame]);
            *amount = from + (f32::from(row[next]) - from) * share;
        }
        true
    }

    /// 这一帧用到的槽、它显示的部件和颜色。
    pub fn seen(&self, frame: usize) -> impl Iterator<Item = (usize, u16, [u8; 4])> {
        self.slots.iter().enumerate().map(move |(row, &slot)| {
            let color = |channel| self.colors[(row * 4 + channel) * self.frames + frame];
            (
                usize::from(slot),
                self.held[row * self.frames + frame],
                std::array::from_fn(color),
            )
        })
    }

    pub fn order(&self, frame: usize) -> usize {
        usize::from(self.orders[frame])
    }
}

impl Layer {
    /// 每一段的每一帧按 `shares` 各占多少加起来，每种动法要多加多少，交给 `add`。
    pub fn add(&self, shares: &[(usize, f32)], mut add: impl FnMut(usize, f32)) {
        let length = self.amounts.len() / self.ways.len().max(1);
        for (row, &way) in self.amounts.chunks_exact(length.max(1)).zip(&self.ways) {
            let sum = shares
                .iter()
                .map(|&(at, share)| f32::from(row[at]) * share)
                .sum();
            add(usize::from(way), sum);
        }
    }
}

fn read_carried(figure: &Figure, at: &CarriedAt, content: &[u8]) -> Result<Carried, String> {
    /// 转动、挪动取整到多细，和 `figure.py` 里的一样。
    const STEPS: [f32; 6] = [
        1.0 / 16384.0,
        1.0 / 16384.0,
        1.0 / 16384.0,
        1.0 / 16384.0,
        0.25,
        0.25,
    ];
    let mut content = Reader(content);
    let order: Vec<i16> = content.numbers(at.steps, i16::from_le_bytes)?;
    let parents: Vec<i16> = content.numbers(at.bones, i16::from_le_bytes)?;
    let first: Vec<i32> = content.numbers(at.bones * 6, i32::from_le_bytes)?;
    let moving = content.take((at.bones * 6).div_ceil(8))?;
    let moves = joined(content.take(at.moving * at.frames * 2)?);
    let mut places = vec![[0.0; 6]; at.bones * at.frames];
    let mut row = moves.chunks_exact(at.frames.max(1));
    for (index, &first) in first.iter().enumerate() {
        let (bone, side) = (index / 6, index % 6);
        let moves = moving[index / 8] & (128 >> (index % 8)) != 0;
        let moves = moves.then(|| row.next()).flatten();
        let mut now = first;
        for frame in 0..at.frames {
            // 第一帧写的就是它自己
            now += moves
                .filter(|_| frame > 0)
                .map_or(0, |moves| i32::from(moves[frame]));
            places[frame * at.bones + bone][side] = now as f32 * STEPS[side];
        }
    }
    let bones: Vec<u16> = content.numbers(at.springs, u16::from_le_bytes)?;
    let numbers: Vec<[f32; 8]> = content.groups(at.springs, f32::from_le_bytes)?;
    let parts: Vec<u16> = content.numbers(at.parts, u16::from_le_bytes)?;
    let hung = parts.iter().map(|&part| {
        figure
            .places
            .get(usize::from(part))
            .map(|place| place.points.len())
    });
    let points = hung
        .sum::<Option<usize>>()
        .ok_or("动作文件里的骨骼对不上")?;
    let mut starts = vec![0u32];
    for &count in content.take(points)? {
        starts.push(starts[starts.len() - 1] + u32::from(count));
    }
    let near: Vec<u16> = content.numbers(at.pulls, u16::from_le_bytes)?;
    let spots: Vec<[f32; 3]> = content.groups(at.pulls, f32::from_le_bytes)?;
    content.end()?;
    let known = |bone: usize| bone < at.bones;
    if at.frames == 0
        || starts[starts.len() - 1] as usize != at.pulls
        || !near
            .iter()
            .chain(&bones)
            .all(|&bone| known(usize::from(bone)))
        || !parents.iter().all(|&up| up < 0 || known(up as usize))
        || !order.iter().all(|&step| {
            if step < 0 {
                (-1 - step) < at.springs as i16
            } else {
                known(step as usize)
            }
        })
    {
        return Err("动作文件里的骨骼对不上".into());
    }
    let spring =
        |(&bone, [length, x, y, rotate, shear, inertia, strength, damping]): (&u16, [f32; 8])| {
            Spring {
                bone: usize::from(bone),
                length,
                shift: [x, y],
                rotate,
                shear,
                inertia,
                strength,
                damping,
            }
        };
    let pull = |(&bone, [x, y, weight]): (&u16, [f32; 3])| Pull {
        bone,
        at: [x, y],
        weight,
    };
    Ok(Carried {
        order,
        parents,
        places,
        springs: bones.iter().zip(numbers).map(spring).collect(),
        parts,
        pulls: near.iter().zip(spots).map(pull).collect(),
        starts,
    })
}

/// 解开一块。
fn open(body: &[u8], [at, length, size]: Block) -> Result<Vec<u8>, String> {
    let packed = body.get(at..at + length).ok_or("动作文件不完整")?;
    let content = decompress_to_vec_zlib_with_limit(packed, size).map_err(|e| e.to_string())?;
    if content.len() != size {
        return Err("动作文件不完整".into());
    }
    Ok(content)
}

/// 依次读一块里的内容。
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, length: usize) -> Result<&'a [u8], String> {
        let (now, rest) = self.0.split_at_checked(length).ok_or("动作文件不完整")?;
        self.0 = rest;
        Ok(now)
    }

    fn numbers<const SIZE: usize, T>(
        &mut self,
        count: usize,
        read: fn([u8; SIZE]) -> T,
    ) -> Result<Vec<T>, String> {
        let content = self.take(count * SIZE)?.as_chunks().0;
        Ok(content.iter().map(|bytes| read(*bytes)).collect())
    }

    fn groups<const SIZE: usize, const EACH: usize, T: Copy>(
        &mut self,
        count: usize,
        read: fn([u8; SIZE]) -> T,
    ) -> Result<Vec<[T; EACH]>, String> {
        Ok(self.numbers(count * EACH, read)?.as_chunks().0.to_vec())
    }

    fn pairs<const SIZE: usize, T: Copy>(
        &mut self,
        count: usize,
        read: fn([u8; SIZE]) -> T,
    ) -> Result<Vec<[T; 2]>, String> {
        self.groups(count, read)
    }

    /// 正好读完了。
    fn end(self) -> Result<(), String> {
        if self.0.is_empty() {
            Ok(())
        } else {
            Err("动作文件里多出了内容".into())
        }
    }
}

/// 低字节在前半、高字节在后半的整数。
fn joined(planes: &[u8]) -> Vec<i16> {
    let (low, high) = planes.split_at(planes.len() / 2);
    low.iter()
        .zip(high)
        .map(|(&low, &high)| i16::from_le_bytes([low, high]))
        .collect()
}

fn unsigned(planes: &[u8]) -> Vec<u16> {
    joined(planes)
        .into_iter()
        .map(|number| number as u16)
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{super::sample::altered, Figure};

    #[test]
    fn a_file_that_does_not_add_up_is_refused_rather_than_drawn() {
        let read = |change: fn(&mut Value)| {
            let file = altered(json!({}), &[("stand", &[("wave", 100)])], change);
            let figure = Figure::read(&file)?;
            figure.posture("stand")?;
            figure.act("stand", "wave").map(drop)
        };
        assert!(read(|_| {}).is_ok());
        let changes: [fn(&mut Value); 8] = [
            |header| header["postures"]["stand"]["blink"]["side"] = json!(1),
            |header| header["names"]["body"] = json!(1),
            |header| header["postures"]["stand"]["idle"]["frames"] = json!(0),
            |header| header["postures"]["stand"]["acts"]["wave"]["frames"] = json!(0),
            |header| header["postures"]["stand"]["faces"]["smile"] = json!([[1, 0]]),
            |header| header["postures"]["stand"]["faces"]["smile"] = json!([[0, 2]]),
            |header| header["postures"]["stand"]["talks"]["short"]["parts"] = json!([]),
            |header| header["parts"][0]["points"] = json!(2),
        ];
        for (index, change) in changes.into_iter().enumerate() {
            assert!(read(change).is_err(), "第 {index} 种");
        }
    }
}
