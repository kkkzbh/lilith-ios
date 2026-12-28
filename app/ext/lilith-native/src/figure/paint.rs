//! 把她画出来。
//!
//! 先按两倍大小把她画在一边，再连同底色一起缩到画面上：直接按显示的大小画，细线条会断。边缘平滑要的缓冲区很大，
//! 所以只画她占的那一块，横着分成几条，一条画完再用同一块地方画下一条。

use std::mem::offset_of;

use bytemuck::{Pod, Zeroable, bytes_of, cast_slice};
use nsh_gpu::{GpuFrame, wgpu};

use super::{
    body::Body,
    data::{Blend, Figure, Picture, Pixels},
    portrait::Manners,
};

/// 横竖各多画几倍再缩小。
const SAMPLES: u32 = 2;
/// 每个像素取几个点，边缘才平滑。
const SMOOTH: u32 = 4;
/// 分成几条画。手机的显卡本来就一小块一小块地画，中间的缓冲区不占内存，分条反而慢。
const STRIPS: u32 = if cfg!(any(target_os = "ios", target_os = "android")) {
    1
} else {
    4
};
/// 画的那一块按这么多像素凑整，她动一动时不用每次重新要缓冲区。
const GRAIN: u32 = 64;
const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const MASK: wgpu::TextureFormat = wgpu::TextureFormat::Stencil8;
/// 底色最多几种。
const STOPS: usize = 4;

const PARTS: &str = "
struct Strip { view: vec4f, corner: vec2f, texel: vec2f }
struct Seen { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) color: vec4f }
@group(0) @binding(0) var sheet: texture_2d<f32>;
@group(0) @binding(1) var soft: sampler;
@group(1) @binding(0) var<uniform> strip: Strip;

@vertex fn place(@location(0) at: vec2f, @location(1) uv: vec2f, @location(2) color: vec4f) -> Seen {
    return Seen(vec4f(at * strip.view.xy + strip.view.zw, 0, 1), uv, vec4f(color.rgb * color.a, color.a));
}
@fragment fn draw(seen: Seen) -> @location(0) vec4f {
    return textureSample(sheet, soft, seen.uv) * seen.color;
}
";

const COMPOSE: &str = "
struct Look { center: vec2f, radius: f32, stops: f32, faded: f32, opacity: f32, colors: array<vec4f, 4> }
struct Strip { view: vec4f, corner: vec2f, texel: vec2f }
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var whole: texture_2d<f32>;
@group(0) @binding(2) var beyond: texture_2d<f32>;
@group(0) @binding(3) var soft: sampler;
@group(1) @binding(0) var<uniform> strip: Strip;

@vertex fn cover(@builtin(vertex_index) corner: u32) -> @builtin(position) vec4f {
    return vec4f(f32(corner & 1) * 4 - 1, f32(corner >> 1) * 4 - 1, 0, 1);
}
fn over(top: vec4f, below: vec4f) -> vec4f { return top + below * (1 - top.a); }
fn finish(all: vec4f) -> vec4f {
    let gray = vec3f(dot(all.rgb, vec3f(0.2126, 0.7152, 0.0722)));
    return vec4f(mix(all.rgb, gray, look.faded), all.a) * look.opacity;
}

// 整个她
@fragment fn plain(@builtin(position) at: vec4f) -> @location(0) vec4f {
    return finish(textureSampleLevel(whole, soft, (at.xy - strip.corner) * strip.texel, 0));
}

// 圆框里的她，写明了的部件（例如头上的蝴蝶结）可以伸到圆框外面
@fragment fn framed(@builtin(position) at: vec4f) -> @location(0) vec4f {
    let from_center = at.xy - look.center;
    let radius = look.radius;
    let within = clamp(radius - length(from_center) + 0.5, 0, 1);
    // 往圆里多画一像素，接缝才不会透出底色
    let outer = 1 - clamp(radius - 1 - length(from_center) + 0.5, 0, 1);
    let along = clamp(length(from_center + vec2f(0, radius * 0.25)) / (radius * 1.2), 0, 1) * (look.stops - 1);
    let first = min(u32(along), u32(look.stops) - 2);
    let light = mix(look.colors[first], look.colors[first + 1], along - f32(first));
    let uv = (at.xy - strip.corner) * strip.texel;
    let back = over(textureSampleLevel(beyond, soft, uv, 0) * outer, light * within);
    return finish(over(textureSampleLevel(whole, soft, uv, 0) * within, back));
}
";

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Vertex {
    at: [f32; 2],
    uv: [u16; 2],
    color: [u8; 4],
}

/// 一条画面：骨骼坐标怎么换到这一条里，这一条的左上角在画面的哪里，画面的一个像素在缓冲区里占多少。
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Strip {
    view: [f32; 4],
    corner: [f32; 2],
    texel: [f32; 2],
}

/// 圆框和底色、褪去多少颜色、多不透明。
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Look {
    center: [f32; 2],
    radius: f32,
    stops: f32,
    faded: f32,
    opacity: f32,
    space: [f32; 2],
    colors: [[f32; 4]; STOPS],
}

/// 一次画的一段三角形，和画的时候怎么用遮罩。
struct Run {
    how: How,
    corners: std::ops::Range<u32>,
}

#[derive(Clone, Copy, PartialEq)]
enum How {
    Plain(Blend),
    /// 围出遮罩，和用完擦掉。
    Fence,
    Clear,
    /// 只画在遮罩里面。
    Fenced(Blend),
}

/// 骨骼坐标怎么换到画面上：原点在哪个像素，一个单位多少像素。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub origin: [f32; 2],
    pub unit: f32,
}

/// 圆框：圆心和半径（骨骼坐标），底色，能伸到外面的槽。
struct Disc {
    at: [f32; 3],
    outside: Vec<bool>,
}

/// 画面上的一块，用像素。
#[derive(Clone, Copy, Debug, PartialEq)]
struct Region {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

/// 跟着要画的那一块变大的几张图，一条那么大。
struct Canvas {
    width: u32,
    height: u32,
    smooth: wgpu::TextureView,
    mask: wgpu::TextureView,
    /// 整个她，和能伸到圆框外面的部件；没有圆框时只有前一张。
    layers: Vec<wgpu::TextureView>,
    bind: wgpu::BindGroup,
}

pub struct Painter {
    /// 每种叠法各一个，照 [`Blend`] 的次序。
    plain: [wgpu::RenderPipeline; 2],
    fence: wgpu::RenderPipeline,
    clear: wgpu::RenderPipeline,
    fenced: [wgpu::RenderPipeline; 2],
    sheet: wgpu::BindGroup,
    vertices: wgpu::Buffer,
    corners: wgpu::Buffer,
    /// 每条画面的 [`Strip`]，隔这么多字节一个。
    strips: wgpu::Buffer,
    stride: u32,
    strip: wgpu::BindGroup,
    compose: wgpu::RenderPipeline,
    composing: wgpu::BindGroupLayout,
    disc: Option<Disc>,
    look: Look,
    look_buffer: wgpu::Buffer,
    soft: wgpu::Sampler,
    canvas: Option<Canvas>,
}

impl Painter {
    /// `framed` 是头像的圆框；画整个她时没有。
    pub fn new(
        frame: &GpuFrame<'_>,
        figure: &Figure,
        picture: &Picture,
        framed: Option<&Manners>,
    ) -> Result<Self, String> {
        let device = frame.device();
        let sheet = upload(frame, picture)?;
        let soft = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        let fragment = wgpu::ShaderStages::FRAGMENT;
        let texture = wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        };
        let filter = wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering);
        let uniform = |has_dynamic_offset| wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset,
            min_binding_size: None,
        };
        let drawing = layout(device, &[(fragment, texture), (fragment, filter)]);
        let stripped = layout(
            device,
            &[(wgpu::ShaderStages::VERTEX_FRAGMENT, uniform(true))],
        );
        let composing = layout(
            device,
            &[
                (fragment, uniform(false)),
                (fragment, texture),
                (fragment, texture),
                (fragment, filter),
            ],
        );
        let shared = |first| {
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                bind_group_layouts: &[Some(first), Some(&stripped)],
                ..Default::default()
            })
        };
        // 几种画法用同一份贴图和位置
        let (parts, drawn) = (shader(device, PARTS), shared(&drawing));
        let pipeline = |how| parts_pipeline(device, &drawn, &parts, how);
        let blends =
            |how: fn(Blend) -> How| [Blend::Over, Blend::Screen].map(|blend| pipeline(how(blend)));
        let compose = shader(device, COMPOSE);

        let stride = (size_of::<Strip>() as u32)
            .next_multiple_of(device.limits().min_uniform_buffer_offset_alignment);
        let strips = buffer(
            device,
            (stride * STRIPS) as usize,
            wgpu::BufferUsages::UNIFORM,
        );
        let one = wgpu::BindingResource::Buffer(wgpu::BufferBinding {
            buffer: &strips,
            offset: 0,
            size: wgpu::BufferSize::new(size_of::<Strip>() as u64),
        });
        let points = figure.shape.middles.len();
        let most = figure.shape.triangles.len() * 3 + points * 6;

        let mut look = Look {
            opacity: 1.0,
            stops: 2.0,
            ..Zeroable::zeroed()
        };
        let disc = framed.map(|manners| {
            let stops = manners
                .backdrop
                .iter()
                .filter_map(|color| read_color(color));
            let stops = stops
                .zip(&mut look.colors)
                .map(|(color, into)| *into = color)
                .count();
            if stops == 1 {
                look.colors[1] = look.colors[0];
            }
            look.stops = stops.max(2) as f32;
            let mut outside = vec![false; figure.header.slots];
            for slot in manners
                .outside
                .iter()
                .filter_map(|name| figure.header.names.get(name))
            {
                outside[*slot] = true;
            }
            Disc {
                at: manners.disc,
                outside,
            }
        });
        Ok(Self {
            plain: blends(How::Plain),
            fence: pipeline(How::Fence),
            clear: pipeline(How::Clear),
            fenced: blends(How::Fenced),
            sheet: bind(
                device,
                &drawing,
                &[
                    wgpu::BindingResource::TextureView(&sheet.create_view(&Default::default())),
                    wgpu::BindingResource::Sampler(&soft),
                ],
            ),
            vertices: buffer(
                device,
                points * size_of::<Vertex>(),
                wgpu::BufferUsages::VERTEX,
            ),
            corners: buffer(
                device,
                most * 2 * size_of::<u32>(),
                wgpu::BufferUsages::INDEX,
            ),
            strip: bind(device, &stripped, &[one]),
            strips,
            stride,
            compose: device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("figure compose"),
                layout: Some(&shared(&composing)),
                vertex: wgpu::VertexState {
                    module: &compose,
                    entry_point: None,
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &compose,
                    entry_point: Some(if disc.is_some() { "framed" } else { "plain" }),
                    compilation_options: Default::default(),
                    targets: &[Some(frame.format().into())],
                }),
                multiview_mask: None,
                cache: None,
            }),
            composing,
            disc,
            look,
            look_buffer: buffer(device, size_of::<Look>(), wgpu::BufferUsages::UNIFORM),
            soft,
            canvas: None,
        })
    }

    /// 画一帧；`faded` 时没有颜色，`opacity` 是多不透明。
    pub fn paint(
        &mut self,
        frame: &mut GpuFrame<'_>,
        body: &Body,
        camera: Camera,
        faded: bool,
        opacity: f32,
    ) {
        let size = [frame.width(), frame.height()];
        let region = match &self.disc {
            // 圆框的底色总要画，整块都算
            Some(_) => Some(Region {
                x: 0,
                y: 0,
                width: size[0],
                height: size[1],
            }),
            None => covered(body, camera, size).filter(|_| opacity > 0.0),
        };
        let target = frame.target().clone();
        let Some(region) = region else {
            frame
                .encoder()
                .begin_render_pass(&wgpu::RenderPassDescriptor {
                    color_attachments: &[Some(cleared(&target))],
                    ..Default::default()
                });
            return;
        };
        let tall = region.height.div_ceil(STRIPS);
        let fits = |canvas: &Canvas| canvas.width >= region.width && canvas.height >= tall;
        if !self.canvas.as_ref().is_some_and(fits) {
            let old = self
                .canvas
                .take()
                .map_or([0; 2], |canvas| [canvas.width, canvas.height]);
            let [width, height] = [region.width.max(old[0]), tall.max(old[1])]
                .map(|side| side.next_multiple_of(GRAIN));
            self.canvas = Some(self.stretch(frame.device(), width, height));
        }
        if let Some(Disc {
            at: [x, y, radius], ..
        }) = self.disc
        {
            self.look.center = [
                camera.origin[0] + x * camera.unit,
                camera.origin[1] - y * camera.unit,
            ];
            self.look.radius = radius * camera.unit;
        }
        self.look.faded = f32::from(u8::from(faded));
        self.look.opacity = opacity;
        let queue = frame.queue();
        queue.write_buffer(&self.look_buffer, 0, bytes_of(&self.look));

        let (mut vertices, mut corners) = (Vec::new(), Vec::new());
        let whole = runs(body, |_| true, &mut vertices, &mut corners);
        let beyond = self
            .disc
            .as_ref()
            .map(|disc| runs(body, |slot| disc.outside[slot], &mut vertices, &mut corners));
        queue.write_buffer(&self.vertices, 0, cast_slice(&vertices));
        queue.write_buffer(&self.corners, 0, cast_slice(&corners));

        let canvas = self.canvas.as_ref().expect("just made");
        let count = region.height.div_ceil(tall);
        let strip = |index: u32| {
            let top = region.y + index * tall;
            let [width, height] = [canvas.width as f32, canvas.height as f32];
            Strip {
                view: [
                    2.0 * camera.unit / width,
                    2.0 * camera.unit / height,
                    2.0 * (camera.origin[0] - region.x as f32) / width - 1.0,
                    1.0 - 2.0 * (camera.origin[1] - top as f32) / height,
                ],
                corner: [region.x as f32, top as f32],
                texel: [1.0 / width, 1.0 / height],
            }
        };
        for index in 0..count {
            queue.write_buffer(
                &self.strips,
                u64::from(index * self.stride),
                bytes_of(&strip(index)),
            );
        }

        let encoder = frame.encoder();
        for index in 0..count {
            let offset = [index * self.stride];
            for (layer, runs) in canvas
                .layers
                .iter()
                .zip(std::iter::once(&whole).chain(&beyond))
            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &canvas.smooth,
                        depth_slice: None,
                        resolve_target: Some(layer),
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                            store: wgpu::StoreOp::Discard,
                        },
                    })],
                    depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                        view: &canvas.mask,
                        depth_ops: None,
                        stencil_ops: Some(wgpu::Operations {
                            load: wgpu::LoadOp::Clear(0),
                            store: wgpu::StoreOp::Discard,
                        }),
                    }),
                    ..Default::default()
                });
                pass.set_bind_group(0, &self.sheet, &[]);
                pass.set_bind_group(1, &self.strip, &offset);
                pass.set_vertex_buffer(0, self.vertices.slice(..));
                pass.set_index_buffer(self.corners.slice(..), wgpu::IndexFormat::Uint32);
                pass.set_stencil_reference(1);
                for Run { how, corners } in runs {
                    pass.set_pipeline(match how {
                        How::Plain(blend) => &self.plain[*blend as usize],
                        How::Fence => &self.fence,
                        How::Clear => &self.clear,
                        How::Fenced(blend) => &self.fenced[*blend as usize],
                    });
                    pass.draw_indexed(corners.clone(), 0, 0..1);
                }
            }
            let mut attachment = cleared(&target);
            if index > 0 {
                attachment.ops.load = wgpu::LoadOp::Load;
            }
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                color_attachments: &[Some(attachment)],
                ..Default::default()
            });
            let top = region.y + index * tall;
            let bottom = (top + tall).min(region.y + region.height);
            pass.set_scissor_rect(region.x, top, region.width, bottom - top);
            pass.set_pipeline(&self.compose);
            pass.set_bind_group(0, &canvas.bind, &[]);
            pass.set_bind_group(1, &self.strip, &offset);
            pass.draw(0..3, 0..1);
        }
    }

    fn stretch(&self, device: &wgpu::Device, width: u32, height: u32) -> Canvas {
        let texture = |format, sample_count, usage| {
            let size = wgpu::Extent3d {
                width: width * SAMPLES,
                height: height * SAMPLES,
                depth_or_array_layers: 1,
            };
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("figure canvas"),
                size,
                mip_level_count: 1,
                sample_count,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | usage,
                view_formats: &[],
            });
            texture.create_view(&Default::default())
        };
        // 只在画的那一下用得到：手机的显卡一小块一小块地画，这两张用不着占内存
        let passing = wgpu::TextureUsages::TRANSIENT_ATTACHMENT;
        let count = if self.disc.is_some() { 2 } else { 1 };
        let layers: Vec<_> = (0..count)
            .map(|_| texture(COLOR, 1, wgpu::TextureUsages::TEXTURE_BINDING))
            .collect();
        let bind = bind(
            device,
            &self.composing,
            &[
                self.look_buffer.as_entire_binding(),
                wgpu::BindingResource::TextureView(&layers[0]),
                wgpu::BindingResource::TextureView(&layers[count - 1]),
                wgpu::BindingResource::Sampler(&self.soft),
            ],
        );
        Canvas {
            width,
            height,
            smooth: texture(COLOR, SMOOTH, passing),
            mask: texture(MASK, SMOOTH, passing),
            layers,
            bind,
        }
    }
}

/// 头像怎么摆：画面是正方形，边长是圆框直径的 1.5 倍，圆框贴着底边居中，和网页的 `figure.ts` 一样。
pub fn framed([x, y, radius]: [f32; 3], [width, height]: [u32; 2]) -> Camera {
    let side = width.min(height).max(1) as f32;
    let unit = side / (radius * 3.0);
    Camera {
        origin: [side / 2.0 - x * unit, side * 2.0 / 3.0 + y * unit],
        unit,
    }
}

/// 显示着的部件在画面上占的那一块；都在画面外时没有。
fn covered(body: &Body, camera: Camera, size: [u32; 2]) -> Option<Region> {
    let (mut low, mut high) = ([f32::INFINITY; 2], [f32::NEG_INFINITY; 2]);
    for &held in body.held.iter().filter(|&&held| held > 0) {
        let index = usize::from(held) - 1;
        if body.figure.header.parts[index].mask.is_some() {
            continue;
        }
        for [x, y] in &body.points[body.figure.places[index].points.clone()] {
            let at = [
                camera.origin[0] + x * camera.unit,
                camera.origin[1] - y * camera.unit,
            ];
            low = std::array::from_fn(|side| low[side].min(at[side]));
            high = std::array::from_fn(|side| high[side].max(at[side]));
        }
    }
    let [left, top] =
        std::array::from_fn(|side| (low[side] - 1.0).floor().clamp(0.0, size[side] as f32) as u32);
    let [right, bottom] =
        std::array::from_fn(|side| (high[side] + 1.0).ceil().clamp(0.0, size[side] as f32) as u32);
    (right > left && bottom > top).then(|| Region {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
    })
}

/// 把贴图交给显卡。
fn upload(frame: &GpuFrame<'_>, picture: &Picture) -> Result<wgpu::Texture, String> {
    let device = frame.device();
    let (format, bytes, rows, pixels) = match &picture.pixels {
        Pixels::Plain(pixels) => (COLOR, picture.width * 4, picture.height, pixels),
        Pixels::Packed(blocks) => {
            if !device
                .features()
                .contains(wgpu::Features::TEXTURE_COMPRESSION_BC)
            {
                return Err("这块显卡读不了压缩过的贴图".into());
            }
            (
                wgpu::TextureFormat::Bc7RgbaUnorm,
                picture.width / 4 * 16,
                picture.height / 4,
                blocks,
            )
        }
    };
    let size = wgpu::Extent3d {
        width: picture.width,
        height: picture.height,
        depth_or_array_layers: 1,
    };
    let sheet = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("figure"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let layout = wgpu::TexelCopyBufferLayout {
        offset: 0,
        bytes_per_row: Some(bytes),
        rows_per_image: Some(rows),
    };
    frame
        .queue()
        .write_texture(sheet.as_image_copy(), pixels, layout, size);
    Ok(sheet)
}

/// 清空画面用的一次绘制，她还没读好时也用。
pub fn cleared(target: &wgpu::TextureView) -> wgpu::RenderPassColorAttachment<'_> {
    wgpu::RenderPassColorAttachment {
        view: target,
        depth_slice: None,
        resolve_target: None,
        ops: wgpu::Operations {
            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
            store: wgpu::StoreOp::Store,
        },
    }
}

/// 从后往前排好要画的三角形，挨着的、画法一样的合成一段；顶点只放用得到的。只画 `wanted` 的槽，遮罩照样管用。
fn runs(
    body: &Body,
    wanted: impl Fn(usize) -> bool,
    vertices: &mut Vec<Vertex>,
    corners: &mut Vec<u32>,
) -> Vec<Run> {
    let figure = &body.figure;
    let mut runs: Vec<Run> = Vec::new();
    let mut push = |how, corners: &mut Vec<u32>, more: &mut dyn Iterator<Item = u32>| {
        let from = corners.len() as u32;
        corners.extend(more);
        let to = corners.len() as u32;
        match runs.last_mut() {
            Some(last) if last.how == how && matches!(how, How::Plain(_) | How::Fenced(_)) => {
                last.corners.end = to;
            }
            _ => runs.push(Run {
                how,
                corners: from..to,
            }),
        }
    };
    // 正管用的遮罩：围成它的三角形，和管到哪个槽
    let mut fence: Option<(Vec<u32>, usize)> = None;
    for &slot in &figure.orders[body.order] {
        let slot = usize::from(slot);
        if let Some(index) = body.held[slot].checked_sub(1).map(usize::from) {
            let (part, place) = (&figure.header.parts[index], &figure.places[index]);
            let first = vertices.len() as u32;
            let mut points = || {
                let (at, uvs) = (
                    &body.points[place.points.clone()],
                    &figure.shape.uvs[place.points.clone()],
                );
                let color = body.colors[slot];
                vertices.extend(
                    at.iter()
                        .zip(uvs)
                        .map(|(&at, &uv)| Vertex { at, uv, color }),
                );
            };
            if let Some(until) = part.mask {
                if fence.is_none() {
                    points();
                    // 从第一个角连出去的三角形，一个点盖住奇数次才在里面，什么形状都行
                    let last = (part.points as u32).saturating_sub(1);
                    let fan: Vec<u32> = (1..last)
                        .flat_map(|at| [first, first + at, first + at + 1])
                        .collect();
                    push(How::Fence, corners, &mut fan.iter().copied());
                    fence = Some((fan, until));
                }
            } else if wanted(slot) {
                points();
                let how = if fence.is_some() {
                    How::Fenced(part.blend)
                } else {
                    How::Plain(part.blend)
                };
                let mine = &figure.shape.triangles[place.triangles.clone()];
                push(
                    how,
                    corners,
                    &mut mine.iter().flatten().map(|&at| first + u32::from(at)),
                );
            }
        }
        if let Some((fan, _)) = fence.take_if(|(_, until)| *until == slot) {
            push(How::Clear, corners, &mut fan.into_iter());
        }
    }
    runs
}

fn layout(
    device: &wgpu::Device,
    all: &[(wgpu::ShaderStages, wgpu::BindingType)],
) -> wgpu::BindGroupLayout {
    let entries: Vec<_> = all
        .iter()
        .zip(0..)
        .map(|(&(visibility, ty), binding)| wgpu::BindGroupLayoutEntry {
            binding,
            visibility,
            ty,
            count: None,
        })
        .collect();
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None,
        entries: &entries,
    })
}

fn bind(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    all: &[wgpu::BindingResource<'_>],
) -> wgpu::BindGroup {
    let entries: Vec<_> = all
        .iter()
        .zip(0..)
        .map(|(resource, binding)| wgpu::BindGroupEntry {
            binding,
            resource: resource.clone(),
        })
        .collect();
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout,
        entries: &entries,
    })
}

fn parts_pipeline(
    device: &wgpu::Device,
    layout: &wgpu::PipelineLayout,
    module: &wgpu::ShaderModule,
    how: How,
) -> wgpu::RenderPipeline {
    let blend = match how {
        How::Plain(blend) | How::Fenced(blend) => Some(blend),
        How::Fence | How::Clear => None,
    };
    let face = wgpu::StencilFaceState {
        compare: match how {
            How::Fenced(_) => wgpu::CompareFunction::Equal,
            _ => wgpu::CompareFunction::Always,
        },
        pass_op: match how {
            How::Fence => wgpu::StencilOperation::Invert,
            How::Clear => wgpu::StencilOperation::Zero,
            _ => wgpu::StencilOperation::Keep,
        },
        fail_op: wgpu::StencilOperation::Keep,
        depth_fail_op: wgpu::StencilOperation::Keep,
    };
    let stencil = wgpu::StencilState {
        front: face,
        back: face,
        read_mask: 1,
        write_mask: 1,
    };
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("figure parts"),
        layout: Some(layout),
        vertex: wgpu::VertexState {
            module,
            entry_point: None,
            compilation_options: Default::default(),
            buffers: &[Some(wgpu::VertexBufferLayout {
                array_stride: size_of::<Vertex>() as u64,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &[
                    attribute(0, wgpu::VertexFormat::Float32x2, offset_of!(Vertex, at)),
                    attribute(1, wgpu::VertexFormat::Unorm16x2, offset_of!(Vertex, uv)),
                    attribute(2, wgpu::VertexFormat::Unorm8x4, offset_of!(Vertex, color)),
                ],
            })],
        },
        primitive: Default::default(),
        depth_stencil: Some(wgpu::DepthStencilState::stencil(MASK, stencil)),
        multisample: wgpu::MultisampleState {
            count: SMOOTH,
            ..Default::default()
        },
        fragment: Some(wgpu::FragmentState {
            module,
            entry_point: None,
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: COLOR,
                blend: Some(match blend {
                    Some(Blend::Screen) => wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            dst_factor: wgpu::BlendFactor::OneMinusSrc,
                            ..wgpu::BlendComponent::OVER
                        },
                        alpha: wgpu::BlendComponent::OVER,
                    },
                    _ => wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING,
                }),
                write_mask: if blend.is_some() {
                    wgpu::ColorWrites::ALL
                } else {
                    wgpu::ColorWrites::empty()
                },
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}

fn attribute(
    shader_location: u32,
    format: wgpu::VertexFormat,
    offset: usize,
) -> wgpu::VertexAttribute {
    wgpu::VertexAttribute {
        format,
        offset: offset as u64,
        shader_location,
    }
}

fn buffer(device: &wgpu::Device, size: usize, usage: wgpu::BufferUsages) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("figure"),
        size: size as u64,
        usage: usage | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

fn shader(device: &wgpu::Device, source: &'static str) -> wgpu::ShaderModule {
    device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("figure"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    })
}

/// 读 `#rrggbb`。
fn read_color(text: &str) -> Option<[f32; 4]> {
    let value = u32::from_str_radix(text.strip_prefix('#')?, 16).ok()?;
    let [_, red, green, blue] = value.to_be_bytes();
    Some([red, green, blue, 255].map(|channel| f32::from(channel) / 255.0))
}
