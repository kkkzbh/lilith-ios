//! 接一个窗口的画面。KWin 一秒只送这里要的几帧，不为它多画。

use std::{
    cell::{Cell, RefCell},
    io::Cursor,
    rc::Rc,
    sync::{Arc, Mutex},
};

use pipewire::{
    core::CoreRc,
    keys,
    main_loop::MainLoopRc,
    properties::properties,
    registry::{Listener as RegistryListener, RegistryRc},
    spa::{
        param::{
            ParamType,
            format::{FormatProperties, MediaSubtype, MediaType},
            video::{VideoFormat, VideoInfoRaw},
        },
        pod::{Pod, Value, object, property, serialize::PodSerializer},
        utils::{Direction, Fraction, Rectangle, SpaTypes},
    },
    stream::{StreamFlags, StreamListener, StreamRc},
};

use super::{Listened, Now, locked};
use crate::{FRAMES_PER_SECOND, picture::Frame};

/// 窗口最大到这么多点。
const LARGEST: Rectangle = Rectangle {
    width: 16_384,
    height: 16_384,
};

type Capture = Listened<StreamListener<VideoInfoRaw>, StreamRc>;

/// 听着的东西，丢掉就不看了。
pub struct Screen {
    capturing: Rc<RefCell<Option<Capture>>>,
    gone: Rc<Cell<bool>>,
    _listener: RegistryListener,
    _registry: RegistryRc,
}

/// 从现在起把 `source` 号的画面写进 `now`；它没有了就停下 `turning`。
pub fn follow(
    core: &CoreRc,
    turning: &MainLoopRc,
    source: u32,
    now: Arc<Mutex<Now>>,
) -> Result<Screen, pipewire::Error> {
    let registry = core.get_registry_rc()?;
    let (capturing, gone) = (Rc::new(RefCell::new(None)), Rc::new(Cell::new(false)));
    let listener = registry
        .add_listener_local()
        .global({
            let (core, capturing) = (core.clone(), capturing.clone());
            move |object| {
                let serial = object.props.and_then(|props| props.get("object.serial"));
                if let (true, Some(serial)) = (object.id == source, serial) {
                    *capturing.borrow_mut() = capture(&core, serial, now.clone())
                        .inspect_err(|error| eprintln!("接不上画面：{error}"))
                        .ok();
                }
            }
        })
        .global_remove({
            let (turning, gone) = (turning.clone(), gone.clone());
            move |id| {
                if id == source {
                    gone.set(true);
                    turning.quit();
                }
            }
        })
        .register();
    Ok(Screen {
        capturing,
        gone,
        _listener: listener,
        _registry: registry,
    })
}

impl Screen {
    /// 接上了，也还在。
    pub fn found(&self) -> bool {
        self.capturing.borrow().is_some() && !self.gone.get()
    }
}

fn capture(core: &CoreRc, serial: &str, now: Arc<Mutex<Now>>) -> Result<Capture, pipewire::Error> {
    let stream = StreamRc::new(
        core.clone(),
        "Lilith",
        properties! {
            *keys::MEDIA_TYPE => "Video",
            *keys::MEDIA_CATEGORY => "Capture",
            *keys::MEDIA_ROLE => "Screen",
            *keys::NODE_NAME => "lilith-sees",
            "target.object" => serial,
            "node.dont-reconnect" => "true",
        },
    )?;
    let listener = stream
        .add_local_listener_with_user_data(VideoInfoRaw::default())
        .param_changed(|_, format, id, param| {
            if let (true, Some(param)) = (id == ParamType::Format.as_raw(), param) {
                let _ = format.parse(param);
            }
        })
        .process(move |stream, format| {
            // 攒了几帧时只要最新的
            let mut newest = None;
            while let Some(buffer) = stream.dequeue_buffer() {
                newest = Some(buffer);
            }
            let Some(mut buffer) = newest else { return };
            let Some(data) = buffer.datas_mut().first_mut() else {
                return;
            };
            let (from, stride) = (
                data.chunk().offset() as usize,
                data.chunk().stride() as usize,
            );
            // 只有光标动了的，里面没有画面
            if data.chunk().size() == 0 {
                return;
            }
            let bytes = data.data().and_then(|bytes| bytes.get(from..));
            if let Some(frame) = bytes.and_then(|bytes| copied(bytes, stride, format)) {
                locked(&now).frame = Some(Arc::new(frame));
            }
        })
        .register()?;
    let format = object!(
        SpaTypes::ObjectParamFormat,
        ParamType::EnumFormat,
        property!(FormatProperties::MediaType, Id, MediaType::Video),
        property!(FormatProperties::MediaSubtype, Id, MediaSubtype::Raw),
        property!(
            FormatProperties::VideoFormat,
            Choice,
            Enum,
            Id,
            VideoFormat::BGRx,
            VideoFormat::BGRx,
            VideoFormat::BGRA,
            VideoFormat::RGBx,
            VideoFormat::RGBA
        ),
        property!(
            FormatProperties::VideoSize,
            Choice,
            Range,
            Rectangle,
            Rectangle {
                width: 1920,
                height: 1080
            },
            Rectangle {
                width: 1,
                height: 1
            },
            LARGEST
        ),
        property!(
            FormatProperties::VideoFramerate,
            Fraction,
            Fraction { num: 0, denom: 1 }
        ),
        property!(
            FormatProperties::VideoMaxFramerate,
            Choice,
            Range,
            Fraction,
            Fraction {
                num: FRAMES_PER_SECOND,
                denom: 1
            },
            Fraction { num: 1, denom: 1 },
            Fraction {
                num: FRAMES_PER_SECOND,
                denom: 1
            }
        ),
    );
    let (bytes, _) = PodSerializer::serialize(Cursor::new(Vec::new()), &Value::Object(format))
        .expect("这么小的格式写得下");
    let bytes = bytes.into_inner();
    stream.connect(
        Direction::Input,
        None,
        StreamFlags::AUTOCONNECT | StreamFlags::MAP_BUFFERS,
        &mut [Pod::from_bytes(&bytes).expect("刚写好的格式读得回来")],
    )?;
    Ok(Listened {
        _listener: listener,
        subject: stream,
    })
}

/// 抄下一帧，去掉每行末尾的空位，颜色的次序一律换成 BGRX。
fn copied(bytes: &[u8], stride: usize, format: &VideoInfoRaw) -> Option<Frame> {
    let size = format.size();
    let (width, height) = (size.width as usize, size.height as usize);
    if width == 0 || height == 0 || stride < width * 4 {
        return None;
    }
    let mut pixels = Vec::with_capacity(width * height * 4);
    for row in bytes.chunks(stride).take(height) {
        pixels.extend_from_slice(row.get(..width * 4)?);
    }
    if pixels.len() < width * height * 4 {
        return None;
    }
    if matches!(format.format(), VideoFormat::RGBx | VideoFormat::RGBA) {
        let (points, _) = pixels.as_chunks_mut::<4>();
        points.iter_mut().for_each(|point| point.swap(0, 2));
    }
    Some(Frame {
        width,
        height,
        pixels,
    })
}
