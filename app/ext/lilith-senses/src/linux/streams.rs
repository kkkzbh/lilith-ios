//! 一个程序正在放的声音，和各自音量滑块的位置。

use std::{cell::RefCell, collections::BTreeMap, io::Cursor, rc::Rc};

use pipewire::{
    core::CoreRc,
    keys,
    node::{Node, NodeChangeMask, NodeListener},
    registry::{Listener as RegistryListener, RegistryRc},
    spa::{
        param::ParamType,
        pod::{
            Object, Pod, Property, Value, ValueArray, deserialize::PodDeserializer,
            serialize::PodSerializer,
        },
        sys,
        utils::SpaTypes,
    },
    types::ObjectType,
};

use super::Listened;

const PLAYING: &str = "Stream/Output/Audio";

/// 一路正在放的声音。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Playing {
    pub serial: String,
    /// 滑块的值，每个声道一个；还没听说时为空。
    pub slider: Vec<f32>,
    pub muted: bool,
}

/// 见本模块说明。
pub struct Streams {
    parts: RefCell<BTreeMap<u32, Part>>,
    pid: u32,
    changed: Box<dyn Fn(&Self)>,
}

struct Part {
    playing: Playing,
    /// 是要找的那个程序放的。
    ours: bool,
    node: Rc<Listened<NodeListener, Node>>,
}

/// 听着的东西，丢掉就不听了。
pub struct Following {
    pub streams: Rc<Streams>,
    _listener: RegistryListener,
    _registry: RegistryRc,
}

/// 跟着 `pid` 放的声音，多了、少了、滑块动了就叫 `changed`。
pub fn follow(
    core: &CoreRc,
    pid: u32,
    changed: impl Fn(&Streams) + 'static,
) -> Result<Following, pipewire::Error> {
    let registry = core.get_registry_rc()?;
    let streams = Rc::new(Streams {
        parts: RefCell::default(),
        pid,
        changed: Box::new(changed),
    });
    let clients = RefCell::new(BTreeMap::new());
    let listener = registry
        .add_listener_local()
        .global({
            let (registry, streams) = (registry.downgrade(), streams.clone());
            move |object| {
                let (Some(registry), Some(props)) = (registry.upgrade(), object.props) else {
                    return;
                };
                let number = |key: &str| props.get(key).and_then(|text| text.parse::<u32>().ok());
                match object.type_ {
                    ObjectType::Client => {
                        if let Some(process) = number("pipewire.sec.pid") {
                            clients.borrow_mut().insert(object.id, process);
                        }
                    }
                    ObjectType::Node if props.get(*keys::MEDIA_CLASS) == Some(PLAYING) => {
                        let serial = props.get("object.serial").unwrap_or_default().to_owned();
                        let of =
                            number("client.id").and_then(|id| clients.borrow().get(&id).copied());
                        if let Ok(node) = registry.bind(object) {
                            streams.appeared(object.id, serial, of, node);
                        }
                    }
                    _ => {}
                }
            }
        })
        .global_remove({
            let streams = streams.clone();
            move |id| {
                let gone = streams.parts.borrow_mut().remove(&id);
                if gone.is_some_and(|part| part.ours) {
                    (streams.changed)(&streams);
                }
            }
        })
        .register();
    Ok(Following {
        streams,
        _listener: listener,
        _registry: registry,
    })
}

impl Streams {
    fn appeared(self: &Rc<Self>, id: u32, serial: String, client: Option<u32>, node: Node) {
        let listener = node
            .add_listener_local()
            .info({
                let streams = Rc::downgrade(self);
                move |info| {
                    // 只有属性变了的那次才带着属性，别的时候是空的
                    if !info.change_mask().contains(NodeChangeMask::PROPS) {
                        return;
                    }
                    // 经 PulseAudio 接口放的，连着 PipeWire 的都是同一个转接的程序，真正的写在声音自己身上
                    let own = (info.props())
                        .and_then(|props| props.get("application.process.id"))
                        .and_then(|text| text.parse().ok());
                    if let (Some(streams), Some(process)) = (streams.upgrade(), own.or(client)) {
                        streams.change(id, |part| part.ours = process == streams.pid);
                    }
                }
            })
            .param({
                let streams = Rc::downgrade(self);
                move |_, kind, _, _, param| {
                    let (Some(streams), ParamType::Props, Some(param)) =
                        (streams.upgrade(), kind, param)
                    else {
                        return;
                    };
                    streams.change(id, |part| read(param, &mut part.playing));
                }
            })
            .register();
        node.subscribe_params(&[ParamType::Props]);
        let part = Part {
            playing: Playing {
                serial,
                ..Playing::default()
            },
            ours: false,
            node: Rc::new(Listened {
                _listener: listener,
                subject: node,
            }),
        };
        self.parts.borrow_mut().insert(id, part);
    }

    fn change(&self, id: u32, change: impl FnOnce(&mut Part)) {
        let changed = {
            let mut parts = self.parts.borrow_mut();
            let Some(part) = parts.get_mut(&id) else {
                return;
            };
            let before = (part.ours, part.playing.clone());
            change(part);
            part.ours && before != (part.ours, part.playing.clone())
        };
        if changed {
            (self.changed)(self);
        }
    }

    /// 这个程序放的，和它们的编号；滑块还没听说的不算。
    pub fn ours(&self) -> Vec<(u32, Playing)> {
        let parts = self.parts.borrow();
        let known = parts
            .iter()
            .filter(|(_, part)| part.ours && !part.playing.slider.is_empty());
        known
            .map(|(id, part)| (*id, part.playing.clone()))
            .collect()
    }

    /// 改一路声音的音量，`which` 是改滑块还是只改实际的响度。
    pub fn set(&self, id: u32, which: Volume, volumes: Vec<f32>) {
        let Some(node) = self.parts.borrow().get(&id).map(|part| part.node.clone()) else {
            return;
        };
        let value = Value::Object(Object {
            type_: SpaTypes::ObjectParamProps.as_raw(),
            id: ParamType::Props.as_raw(),
            properties: vec![Property::new(
                which as u32,
                Value::ValueArray(ValueArray::Float(volumes)),
            )],
        });
        let (bytes, _) =
            PodSerializer::serialize(Cursor::new(Vec::new()), &value).expect("几个数写得下");
        let bytes = bytes.into_inner();
        let pod = Pod::from_bytes(&bytes).expect("刚写好的读得回来");
        node.subject.set_param(ParamType::Props, 0, pod);
    }
}

/// 改哪一个音量。
#[derive(Clone, Copy)]
#[repr(u32)]
pub enum Volume {
    /// 滑块。写一遍，实际的响度也变成它。
    Slider = sys::SPA_PROP_channelVolumes,
    /// 实际的响度，滑块上看不到，系统也不记。
    Actual = sys::SPA_PROP_softVolumes,
}

fn read(param: &Pod, playing: &mut Playing) {
    let Ok((_, Value::Object(props))) = PodDeserializer::deserialize_any_from(param.as_bytes())
    else {
        return;
    };
    for property in props.properties {
        match (property.key, property.value) {
            (sys::SPA_PROP_channelVolumes, Value::ValueArray(ValueArray::Float(volumes))) => {
                playing.slider = volumes;
            }
            (sys::SPA_PROP_mute, Value::Bool(muted)) => playing.muted = muted,
            _ => {}
        }
    }
}
