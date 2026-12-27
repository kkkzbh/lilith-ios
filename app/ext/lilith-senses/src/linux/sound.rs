//! 跟着游戏录它放出的声音；它重开声音时自动接上，对方调它的音量时也跟着知道。

use std::{
    cell::RefCell,
    error::Error,
    io::Cursor,
    sync::{Arc, Mutex},
};

use pipewire::{
    core::CoreRc,
    keys,
    properties::properties,
    spa::{
        param::{
            ParamType,
            audio::{AudioFormat, AudioInfoRaw},
        },
        pod::{Object, Pod, Value, serialize::PodSerializer},
        utils::{Direction, SpaTypes},
    },
    stream::{StreamFlags, StreamListener, StreamRc},
};

use super::{
    Listened, Now, locked,
    streams::{self, Following, Playing},
};
use crate::{hearing::RATE, recording::samples};

type Capture = Listened<StreamListener<()>, StreamRc>;

/// 从现在起录 `pid` 放的声音，录到的和滑块的变化都写进 `now`。
pub fn follow(
    core: &CoreRc,
    pid: u32,
    now: Arc<Mutex<Now>>,
) -> Result<Following, Box<dyn Error + Send + Sync>> {
    let capturing = RefCell::new(None::<(String, Capture)>);
    let recording = core.clone();
    Ok(streams::follow(core, pid, move |streams| {
        let playing = streams.ours();
        let mut capturing = capturing.borrow_mut();
        let followed = (capturing.as_ref())
            .and_then(|(serial, _)| playing.iter().find(|(_, one)| one.serial == *serial));
        let Some((_, one)) = followed.or(playing.first()) else {
            *capturing = None;
            return;
        };
        if followed.is_none() {
            *capturing = capture(&recording, &one.serial, now.clone())
                .inspect_err(|error| eprintln!("录不到游戏的声音：{error}"))
                .ok()
                .map(|capture| (one.serial.clone(), capture));
        }
        let mut now = locked(&now);
        let slider = gain(one);
        now.touched |= followed.is_some() && now.slider != slider;
        now.slider = slider;
    })?)
}

/// 滑块把声音改了多少分贝；静音或拉到底时为 `None`。
fn gain(playing: &Playing) -> Option<f64> {
    let loudest = playing.slider.iter().copied().fold(0.0, f32::max);
    (!playing.muted && loudest > 0.0).then(|| 20.0 * f64::from(loudest).log10())
}

fn capture(core: &CoreRc, serial: &str, now: Arc<Mutex<Now>>) -> Result<Capture, pipewire::Error> {
    let stream = StreamRc::new(
        core.clone(),
        "Lilith",
        properties! {
            *keys::MEDIA_TYPE => "Audio",
            *keys::MEDIA_CATEGORY => "Capture",
            *keys::NODE_NAME => "lilith-hears",
            "target.object" => serial,
            "stream.monitor" => "true",
            "node.dont-reconnect" => "true",
        },
    )?;
    let listener = stream
        .add_local_listener()
        .process(move |stream, ()| {
            let Some(mut buffer) = stream.dequeue_buffer() else {
                return;
            };
            let Some(data) = buffer.datas_mut().first_mut() else {
                return;
            };
            let (from, size) = (data.chunk().offset() as usize, data.chunk().size() as usize);
            if let Some(bytes) = data.data().and_then(|bytes| bytes.get(from..from + size)) {
                locked(&now).heard.extend(samples(bytes));
            }
        })
        .register()?;
    let mut format = AudioInfoRaw::new();
    format.set_format(AudioFormat::S16LE);
    format.set_rate(RATE);
    format.set_channels(1);
    let format = Value::Object(Object {
        type_: SpaTypes::ObjectParamFormat.as_raw(),
        id: ParamType::EnumFormat.as_raw(),
        properties: format.into(),
    });
    let (bytes, _) =
        PodSerializer::serialize(Cursor::new(Vec::new()), &format).expect("这么小的格式写得下");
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
