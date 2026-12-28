//! 这台电脑的声音：默认从哪里放出来、那个设备醒没醒，有没有程序在用麦克风；还能一直放听不见的声音，让设备醒着。
//! 直接问 PipeWire，在单独的线程里等它说，平时睡着。

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    io::Cursor,
    rc::Rc,
    thread,
    time::Duration,
};

use pipewire::{
    channel::{Sender, channel},
    client::{Client, ClientChangeMask},
    context::ContextRc,
    core::{CoreRc, PW_ID_CORE},
    keys,
    main_loop::MainLoopRc,
    metadata::Metadata,
    node::{Node, NodeChangeMask, NodeState},
    properties::properties,
    proxy::ProxyT,
    registry::{GlobalObject, Listener as RegistryListener, RegistryRc},
    spa::{
        param::ParamType,
        param::audio::{AudioFormat, AudioInfoRaw},
        pod::{Object, Pod, Value, serialize::PodSerializer},
        utils::{Direction, SpaTypes, dict::DictRef},
    },
    stream::{StreamFlags, StreamListener, StreamRc},
    types::ObjectType,
};

/// 声音现在怎么样。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Now {
    /// 有程序在用麦克风。
    pub microphone: bool,
    /// 声音默认从哪里放出来；看不出来时为 `None`。
    pub sink: Option<Sink>,
    /// 正在出声的程序，是它们的程序文件名，按字母排。
    pub playing: Vec<String>,
}

/// 一个放声音的设备。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sink {
    pub name: String,
    pub running: bool,
    /// 蓝牙设备的地址。
    pub bluetooth: Option<String>,
}

enum Order {
    Hum,
    Quit,
}

/// 听着声音的变化，放手就不听了，放着的声音也停下。
pub struct Sound(Sender<Order>);

impl Sound {
    /// 一直听着，变了就在那条线程里叫 `tell`。没有 PipeWire，或者断了，就是什么都看不出来，隔一会儿再连。
    pub fn listen(tell: impl Fn(Now) + Send + 'static) -> Self {
        let (sender, orders) = channel();
        thread::Builder::new()
            .name("sound".into())
            .spawn(move || {
                let Ok(turning) = MainLoopRc::new(None) else {
                    return tell(Now::default());
                };
                let (humming, ended) = (Rc::new(Cell::new(false)), Rc::new(Cell::new(false)));
                let line = Rc::new(RefCell::new(None::<Line>));
                let _orders = orders.attach(turning.loop_(), {
                    let (turning, line) = (turning.clone(), line.clone());
                    let (humming, ended) = (humming.clone(), ended.clone());
                    move |order| match order {
                        Order::Hum => {
                            humming.set(true);
                            if let Some(line) = &mut *line.borrow_mut() {
                                line.hum();
                            }
                        }
                        Order::Quit => {
                            ended.set(true);
                            turning.quit();
                        }
                    }
                });
                let later = turning.loop_().add_timer({
                    let turning = turning.clone();
                    move |_| turning.quit()
                });
                let tell = Rc::new(tell);
                while !ended.get() {
                    match Line::open(&turning, tell.clone()) {
                        Ok(mut open) => {
                            if humming.get() {
                                open.hum();
                            }
                            *line.borrow_mut() = Some(open);
                        }
                        Err(error) => {
                            log::info!("看不到这台电脑的声音：{error}");
                            tell(Now::default());
                            let _ = later.update_timer(Some(AGAIN), None);
                        }
                    }
                    turning.run();
                    line.borrow_mut().take();
                }
            })
            .expect("开得了线程");
        Self(sender)
    }

    /// 从现在起放听不见的声音。
    pub fn hum(&self) {
        let _ = self.0.send(Order::Hum);
    }
}

impl Drop for Sound {
    fn drop(&mut self) {
        let _ = self.0.send(Order::Quit);
    }
}

/// 连不上时隔多久再连。
const AGAIN: Duration = Duration::from_secs(5);

/// 连着 PipeWire 的一条线。
struct Line {
    core: CoreRc,
    hum: Option<Listened<StreamListener<u32>, StreamRc>>,
    _listening: (pipewire::core::Listener, RegistryListener),
    _registry: RegistryRc,
}

impl Line {
    fn open(turning: &MainLoopRc, tell: Rc<dyn Fn(Now)>) -> Result<Self, pipewire::Error> {
        let core = ContextRc::new(turning, None)?.connect_rc(None)?;
        let registry = core.get_registry_rc()?;
        let graph = Rc::new(Watched {
            graph: RefCell::default(),
            told: RefCell::default(),
            tell,
        });
        let bound = RefCell::new(HashMap::new());
        let bound = Rc::new(bound);
        let listening = registry
            .add_listener_local()
            .global({
                let (registry, graph, bound) = (registry.downgrade(), graph.clone(), bound.clone());
                move |object| {
                    let Some(registry) = registry.upgrade() else {
                        return;
                    };
                    if let Some(kept) = graph.appeared(&registry, object) {
                        bound.borrow_mut().insert(object.id, kept);
                    }
                }
            })
            .global_remove({
                let graph = graph.clone();
                move |id| {
                    bound.borrow_mut().remove(&id);
                    graph.change(|graph| graph.remove(id));
                }
            })
            .register();
        // 第一次回答时知道有哪些东西，第二次时它们各自的样子也到了，才算看清楚
        let rounds = Cell::new(0);
        let heard = core
            .add_listener_local()
            .done({
                let core = core.downgrade();
                move |id, _| {
                    if id != PW_ID_CORE || rounds.get() == 2 {
                        return;
                    }
                    rounds.set(rounds.get() + 1);
                    match core.upgrade() {
                        Some(core) if rounds.get() == 1 => drop(core.sync(0)),
                        _ => graph.ready(),
                    }
                }
            })
            .error({
                let turning = turning.clone();
                move |id, _, _, message| {
                    if id == PW_ID_CORE {
                        log::info!("PipeWire 断开了：{message}");
                        turning.quit();
                    }
                }
            })
            .register();
        core.sync(0)?;
        Ok(Self {
            core,
            hum: None,
            _listening: (heard, listening),
            _registry: registry,
        })
    }

    fn hum(&mut self) {
        if self.hum.is_none() {
            self.hum = hum(&self.core)
                .inspect_err(|error| log::info!("放不出叫醒设备的声音：{error}"))
                .ok();
        }
    }
}

/// 听着的一样东西。先放手的是听的那一头：它要从被听的里面把自己摘下来，那时东西还得在。字段按先后放手。
struct Listened<Listener, Subject> {
    _listener: Listener,
    _subject: Subject,
}

/// 全是零的话，有的设备会当作没有声音；上下差一两级的杂音听不见。
fn hum(core: &CoreRc) -> Result<Listened<StreamListener<u32>, StreamRc>, pipewire::Error> {
    let stream = StreamRc::new(
        core.clone(),
        "Lilith",
        properties! {
            *keys::MEDIA_TYPE => "Audio",
            *keys::MEDIA_CATEGORY => "Playback",
            *keys::NODE_NAME => "lilith-hum",
        },
    )?;
    const STRIDE: usize = size_of::<i16>();
    let listener = stream
        .add_local_listener_with_user_data(1_u32)
        .process(|stream, seed| {
            let Some(mut buffer) = stream.dequeue_buffer() else {
                return;
            };
            let Some(data) = buffer.datas_mut().first_mut() else {
                return;
            };
            let mut filled = 0;
            let (samples, _) = data.data().unwrap_or_default().as_chunks_mut::<STRIDE>();
            for sample in samples {
                *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let faint = (*seed >> 24) as i16 % 5 - 2;
                *sample = faint.to_le_bytes();
                filled += STRIDE;
            }
            let chunk = data.chunk_mut();
            *chunk.offset_mut() = 0;
            *chunk.stride_mut() = STRIDE as i32;
            *chunk.size_mut() = filled as u32;
        })
        .register()?;
    let mut format = AudioInfoRaw::new();
    format.set_format(AudioFormat::S16LE);
    format.set_rate(48_000);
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
        Direction::Output,
        None,
        StreamFlags::AUTOCONNECT | StreamFlags::MAP_BUFFERS,
        &mut [Pod::from_bytes(&bytes).expect("刚写好的格式读得回来")],
    )?;
    Ok(Listened {
        _listener: listener,
        _subject: stream,
    })
}

/// 听着的东西，丢掉就不听了。
type Kept = Listened<Box<dyn pipewire::proxy::Listener>, Box<dyn ProxyT>>;

/// 声音的各处接法，和最近一次说的。
struct Watched {
    graph: RefCell<Graph>,
    told: RefCell<Option<Now>>,
    tell: Rc<dyn Fn(Now)>,
}

impl Watched {
    /// 都看清楚了，从现在起一变就说。
    fn ready(&self) {
        let now = self.graph.borrow().now();
        *self.told.borrow_mut() = Some(now.clone());
        (self.tell)(now);
    }

    fn change(&self, change: impl FnOnce(&mut Graph)) {
        change(&mut self.graph.borrow_mut());
        let now = self.graph.borrow().now();
        let mut told = self.told.borrow_mut();
        if told.as_ref().is_some_and(|told| *told != now) {
            *told = Some(now.clone());
            drop(told);
            (self.tell)(now);
        }
    }

    /// 多了一样东西；还要接着听它变的，返回听着的东西。
    fn appeared(
        self: &Rc<Self>,
        registry: &RegistryRc,
        object: &GlobalObject<&DictRef>,
    ) -> Option<Kept> {
        let (id, props) = (object.id, object.props?);
        match object.type_ {
            ObjectType::Link => {
                let end = |key| props.get(key).and_then(|node| node.parse().ok());
                let ends = (end("link.output.node")?, end("link.input.node")?);
                self.change(|graph| {
                    graph.links.insert(id, ends);
                });
                None
            }
            ObjectType::Node => {
                let class = props.get(*keys::MEDIA_CLASS)?.to_owned();
                let name = props.get(*keys::NODE_NAME).unwrap_or_default().to_owned();
                let watched = class == RECORDING || class == SOUNDING || class.starts_with(PLAYING);
                let part = Part {
                    class,
                    name,
                    ..Part::default()
                };
                self.change(|graph| {
                    graph.parts.insert(id, part);
                });
                if !watched {
                    return None;
                }
                let node: Node = registry.bind(object).ok()?;
                let watched = self.clone();
                let listener = node
                    .add_listener_local()
                    .info(move |info| {
                        watched.change(|graph| {
                            let Some(part) = graph.parts.get_mut(&id) else {
                                return;
                            };
                            let changed = info.change_mask();
                            if changed.contains(NodeChangeMask::STATE) {
                                part.running = matches!(info.state(), NodeState::Running);
                            }
                            if let Some(props) =
                                (info.props()).filter(|_| changed.contains(NodeChangeMask::PROPS))
                            {
                                part.passing = props.get("node.virtual") == Some("true");
                                part.bluetooth = props.get("api.bluez5.address").map(String::from);
                                part.program = props.get(BINARY).map(String::from);
                                part.client = props.get("client.id").and_then(|id| id.parse().ok());
                            }
                        });
                    })
                    .register();
                Some(Listened {
                    _listener: Box::new(listener),
                    _subject: Box::new(node),
                })
            }
            ObjectType::Client => {
                let client: Client = registry.bind(object).ok()?;
                let watched = self.clone();
                let listener = client
                    .add_listener_local()
                    .info(move |info| {
                        if !info.change_mask().contains(ClientChangeMask::PROPS) {
                            return;
                        }
                        if let Some(program) = info.props().and_then(|props| props.get(BINARY)) {
                            watched.change(|graph| {
                                graph.clients.insert(id, program.to_owned());
                            });
                        }
                    })
                    .register();
                Some(Listened {
                    _listener: Box::new(listener),
                    _subject: Box::new(client),
                })
            }
            ObjectType::Metadata if props.get("metadata.name") == Some("default") => {
                let metadata: Metadata = registry.bind(object).ok()?;
                let watched = self.clone();
                let listener = metadata
                    .add_listener_local()
                    .property(move |_, key, _, value| {
                        // 没有 `key` 时是全都清掉了
                        if key.is_none_or(|key| key == "default.audio.sink") {
                            watched.change(|graph| graph.sink = value.and_then(named));
                        }
                        0
                    })
                    .register();
                Some(Listened {
                    _listener: Box::new(listener),
                    _subject: Box::new(metadata),
                })
            }
            _ => None,
        }
    }
}

/// `{"name":"…"}` 里的名字。
fn named(value: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(value).ok()?;
    Some(value.get("name")?.as_str()?.to_owned())
}

/// 正在录音的程序。放大监听这类系统自己内部用的，种类后面还有字，不算。
const RECORDING: &str = "Stream/Input/Audio";
/// 正在出声的程序。
const SOUNDING: &str = "Stream/Output/Audio";
const PLAYING: &str = "Audio/Sink";
const MICROPHONE: &str = "Audio/Source";
/// 程序文件叫什么。经 PulseAudio 接口放的写在声音上，直接连 PipeWire 的只写在程序上。
const BINARY: &str = "application.process.binary";

/// 设备和程序怎么接在一起。
#[derive(Default)]
struct Graph {
    parts: HashMap<u32, Part>,
    /// 声音从哪里到哪里。
    links: HashMap<u32, (u32, u32)>,
    /// 连着的程序，和它们的程序文件名。
    clients: HashMap<u32, String>,
    /// 默认从哪里放出来。
    sink: Option<String>,
}

#[derive(Default)]
struct Part {
    class: String,
    name: String,
    running: bool,
    /// 只在设备之间转接，不是谁在说话。
    passing: bool,
    bluetooth: Option<String>,
    /// 是哪个程序的：它自己写着的程序文件名，和那个程序的编号。
    program: Option<String>,
    client: Option<u32>,
}

impl Graph {
    fn remove(&mut self, id: u32) {
        self.parts.remove(&id);
        self.links.remove(&id);
        self.clients.remove(&id);
    }

    fn now(&self) -> Now {
        let microphone = (self.links.values()).any(|(from, to)| {
            let (from, to) = (self.parts.get(from), self.parts.get(to));
            from.is_some_and(|from| from.class.starts_with(MICROPHONE))
                && to.is_some_and(|to| to.class == RECORDING && to.running && !to.passing)
        });
        let sink = (self.parts.values())
            .find(|part| part.class.starts_with(PLAYING) && self.sink.as_ref() == Some(&part.name));
        let mut playing: Vec<_> = (self.parts.values())
            .filter(|part| part.class == SOUNDING && part.running)
            .filter_map(|part| (part.program.as_ref()).or_else(|| self.clients.get(&part.client?)))
            .cloned()
            .collect();
        playing.sort();
        playing.dedup();
        Now {
            microphone,
            playing,
            sink: sink.map(|part| Sink {
                name: part.name.clone(),
                running: part.running,
                bluetooth: part.bluetooth.clone(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(class: &str, running: bool, passing: bool) -> Part {
        Part {
            class: class.into(),
            running,
            passing,
            ..Part::default()
        }
    }

    #[test]
    fn a_microphone_is_in_use_only_while_a_program_records_from_it() {
        for (from, recording, expected) in [
            (MICROPHONE, part(RECORDING, true, false), true),
            ("Audio/Source/Virtual", part(RECORDING, true, false), true),
            // 停着的、只是转接的、系统内部的，还有录电脑自己放的声音的，都不是谁在说话
            (MICROPHONE, part(RECORDING, false, false), false),
            (MICROPHONE, part(RECORDING, true, true), false),
            (
                MICROPHONE,
                part("Stream/Input/Audio/Internal", true, false),
                false,
            ),
            (PLAYING, part(RECORDING, true, false), false),
        ] {
            let graph = Graph {
                parts: HashMap::from([(1, part(from, true, false)), (2, recording)]),
                links: HashMap::from([(3, (1, 2))]),
                ..Graph::default()
            };
            assert_eq!(graph.now().microphone, expected, "{from}");
        }
    }

    #[test]
    fn who_plays_is_written_on_the_sound_or_on_the_program() {
        let mut graph = Graph {
            parts: HashMap::from([
                (
                    1,
                    Part {
                        program: Some("firefox".into()),
                        client: Some(8),
                        ..part(SOUNDING, true, false)
                    },
                ),
                (
                    2,
                    Part {
                        client: Some(9),
                        ..part(SOUNDING, true, false)
                    },
                ),
            ]),
            clients: HashMap::from([(8, "pipewire-pulse".into()), (9, "mpv".into())]),
            ..Graph::default()
        };
        assert_eq!(graph.now().playing, ["firefox", "mpv"]);
        graph.remove(9);
        assert_eq!(graph.now().playing, ["firefox"]);
    }

    #[test]
    fn the_sink_in_use_is_the_default_one() {
        let sink = |name: &str| Part {
            name: name.into(),
            ..part(PLAYING, true, false)
        };
        let mut graph = Graph {
            parts: HashMap::from([(1, sink("a")), (2, sink("b"))]),
            sink: named(r#"{"name":"b"}"#),
            ..Graph::default()
        };
        assert_eq!(graph.now().sink.unwrap().name, "b");
        graph.remove(2);
        assert_eq!(graph.now().sink, None);
    }
}
