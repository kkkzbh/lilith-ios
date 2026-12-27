//! 安卓的相机，经系统自带的 Camera2 本机接口（`libcamera2ndk`）打开：一路画面直接进 `Surface`，不经过这里；另一路
//! 只取灰度，隔几张交出一张认二维码。

use std::{
    ffi::{CStr, c_char, c_int, c_void},
    ptr::{null, null_mut},
    slice,
    sync::atomic::{AtomicU32, Ordering},
};

use nsh::jni::{
    JNIEnv,
    objects::JObject,
    sys::{JNIEnv as RawEnv, jobject},
};

/// 每几张画面认一张。相机一秒给三十张左右，张张都认只是费电。
const EVERY: u32 = 4;
/// 挑最接近这个大小的画面：二维码占到取景框三分之一时，每一格仍有好几个点。
const AREA: i32 = 1280 * 960;
const LONGEST: i32 = 1920;

/// 要用的那个相机。
#[derive(Clone, Debug)]
pub struct Lens {
    id: std::ffi::CString,
    pub width: i32,
    pub height: i32,
    /// 相机装歪了多少度。
    pub sensor: i32,
    /// 能一直自己对焦。
    focuses: bool,
}

/// 相机用不了，带着系统的错误码。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Refused(pub i32);

impl Refused {
    /// 没有得到允许。
    pub const DENIED: Self = Self(-10013);
}

/// 画面往哪里画。
pub struct Window(*mut ANativeWindow);

// SAFETY: `ANativeWindow` 可以在任何线程上用，引用计数是原子的。
unsafe impl Send for Window {}

impl Window {
    /// `surface` 是 Java 的 `android.view.Surface`。
    pub fn of(env: &JNIEnv<'_>, surface: &JObject<'_>) -> Option<Self> {
        // SAFETY: 两个都是这次调用里有效的 JNI 指针。
        let window = unsafe { ANativeWindow_fromSurface(env.get_raw(), surface.as_raw()) };
        (!window.is_null()).then_some(Self(window))
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        // SAFETY: 自己的那次引用。
        unsafe { ANativeWindow_release(self.0) }
    }
}

/// 拍着的时候会叫的两件事，都在相机自己的线程上。
pub trait Watch: Send + Sync {
    /// 正中间一块边长 `side` 的灰度画面；返回 `false` 表示还没空看，这一张不要了。
    fn free(&self) -> bool;
    fn seen(&self, side: usize, pixels: Vec<u8>);
    /// 相机被系统收走了，或者坏了。
    fn lost(&self);
}

struct Told {
    watch: Box<dyn Watch>,
    count: AtomicU32,
}

/// 开着的相机，丢掉就关。
pub struct Camera {
    manager: *mut ACameraManager,
    device: *mut ACameraDevice,
    session: *mut ACameraCaptureSession,
    reader: *mut AImageReader,
    outputs: *mut ACaptureSessionOutputContainer,
    /// 一路给取景框，一路给识别；各自用完要还。
    output: [*mut ACaptureSessionOutput; 2],
    target: [*mut ACameraOutputTarget; 2],
    request: *mut ACaptureRequest,
    told: *mut Told,
    _window: Window,
}

fn check(status: i32) -> Result<(), Refused> {
    if status == 0 {
        Ok(())
    } else {
        Err(Refused(status))
    }
}

/// 找后置相机，没有就用随便哪个；一个都没有时为 `None`。
pub fn find() -> Result<Option<Lens>, Refused> {
    // SAFETY: 照文档里的顺序用，借来的都在用完后还。
    unsafe {
        let manager = ACameraManager_create();
        let mut list = null_mut();
        let listed = check(ACameraManager_getCameraIdList(manager, &mut list));
        let mut found: Option<(bool, Lens)> = None;
        if listed.is_ok() {
            let ids = slice::from_raw_parts((*list).ids, (*list).count.max(0) as usize);
            for id in ids {
                let mut about = null_mut();
                if ACameraManager_getCameraCharacteristics(manager, *id, &mut about) != 0 {
                    continue;
                }
                let back = first(about, LENS_FACING) == Some(LENS_FACING_BACK);
                if let Some(lens) = look(about, CStr::from_ptr(*id))
                    && (found.is_none() || back && !found.as_ref().is_some_and(|(back, _)| *back))
                {
                    found = Some((back, lens));
                }
                ACameraMetadata_free(about);
            }
            ACameraManager_deleteCameraIdList(list);
        }
        ACameraManager_delete(manager);
        listed.map(|()| found.map(|(_, lens)| lens))
    }
}

/// 一个相机能给的画面里最合适的大小；给不出要用的两路时为 `None`。
///
/// # Safety
///
/// `about` 是有效的相机说明。
unsafe fn look(about: *const ACameraMetadata, id: &CStr) -> Option<Lens> {
    // SAFETY: 由调用者保证。
    let sizes = unsafe { numbers(about, SCALER_AVAILABLE_STREAM_CONFIGURATIONS) };
    let sizes = sizes.as_chunks::<4>().0;
    let gives = |format, width, height| sizes.contains(&[format, width, height, 0]);
    let &[_, width, height, _] = sizes
        .iter()
        .filter(|[format, width, height, input]| {
            *format == FORMAT_YUV_420_888
                && *input == 0
                && *width.max(height) <= LONGEST
                && gives(FORMAT_PRIVATE, *width, *height)
        })
        .min_by_key(|[_, width, height, _]| (width * height - AREA).abs())?;
    // SAFETY: 由调用者保证。
    let (sensor, modes) = unsafe {
        (
            first(about, SENSOR_ORIENTATION).unwrap_or_default(),
            bytes(about, CONTROL_AF_AVAILABLE_MODES),
        )
    };
    Some(Lens {
        id: id.to_owned(),
        width,
        height,
        sensor,
        focuses: modes.contains(&AF_MODE_CONTINUOUS_PICTURE),
    })
}

impl Camera {
    /// 打开 `lens`，画面直接进 `window`。要等硬件，不能在界面线程上做。
    pub fn open(lens: &Lens, window: Window, watch: Box<dyn Watch>) -> Result<Self, Refused> {
        let told = Box::into_raw(Box::new(Told {
            watch,
            count: AtomicU32::new(0),
        }));
        // SAFETY: 照文档里的顺序用；每样东西一拿到就记进 `camera`，半路出错时由它的 `drop` 还。`told` 在相机关掉
        // 以后才收回。
        unsafe {
            let mut camera = Self {
                manager: ACameraManager_create(),
                device: null_mut(),
                session: null_mut(),
                reader: null_mut(),
                outputs: null_mut(),
                output: [null_mut(); 2],
                target: [null_mut(); 2],
                request: null_mut(),
                told,
                _window: window,
            };
            let mut state = DeviceCallbacks {
                context: told.cast(),
                on_disconnected: Some(disconnected),
                on_error: Some(broken),
            };
            check(ACameraManager_openCamera(
                camera.manager,
                lens.id.as_ptr(),
                &mut state,
                &mut camera.device,
            ))?;
            // 手里一张，相机正在写一张，还有一张排着
            check(AImageReader_new(
                lens.width,
                lens.height,
                FORMAT_YUV_420_888,
                3,
                &mut camera.reader,
            ))?;
            let mut listener = ImageListener {
                context: told.cast(),
                on_image: Some(pictured),
            };
            check(AImageReader_setImageListener(camera.reader, &mut listener))?;
            let mut reading = null_mut();
            check(AImageReader_getWindow(camera.reader, &mut reading))?;

            check(ACaptureSessionOutputContainer_create(&mut camera.outputs))?;
            check(ACameraDevice_createCaptureRequest(
                camera.device,
                TEMPLATE_PREVIEW,
                &mut camera.request,
            ))?;
            for (at, window) in [camera._window.0, reading].into_iter().enumerate() {
                check(ACaptureSessionOutput_create(window, &mut camera.output[at]))?;
                check(ACaptureSessionOutputContainer_add(
                    camera.outputs,
                    camera.output[at],
                ))?;
                check(ACameraOutputTarget_create(window, &mut camera.target[at]))?;
                check(ACaptureRequest_addTarget(camera.request, camera.target[at]))?;
            }
            if lens.focuses {
                let mode = AF_MODE_CONTINUOUS_PICTURE;
                check(ACaptureRequest_setEntry_u8(
                    camera.request,
                    CONTROL_AF_MODE,
                    1,
                    &mode,
                ))?;
            }
            let session = SessionCallbacks {
                context: null_mut(),
                on_closed: Some(ignored),
                on_ready: Some(ignored),
                on_active: Some(ignored),
            };
            check(ACameraDevice_createCaptureSession(
                camera.device,
                camera.outputs,
                &session,
                &mut camera.session,
            ))?;
            check(ACameraCaptureSession_setRepeatingRequest(
                camera.session,
                null_mut(),
                1,
                &mut camera.request,
                null_mut(),
            ))?;
            Ok(camera)
        }
    }
}

impl Drop for Camera {
    fn drop(&mut self) {
        // SAFETY: 都是自己拿到的，各还一次。先停画面再关相机；关完、画面也不再来了，才收回它们会叫的 `told`。
        unsafe {
            if !self.session.is_null() {
                ACameraCaptureSession_stopRepeating(self.session);
                ACameraCaptureSession_close(self.session);
            }
            if !self.device.is_null() {
                ACameraDevice_close(self.device);
            }
            if !self.request.is_null() {
                ACaptureRequest_free(self.request);
            }
            for target in self.target {
                if !target.is_null() {
                    ACameraOutputTarget_free(target);
                }
            }
            for output in self.output {
                if !output.is_null() {
                    ACaptureSessionOutput_free(output);
                }
            }
            if !self.outputs.is_null() {
                ACaptureSessionOutputContainer_free(self.outputs);
            }
            if !self.reader.is_null() {
                AImageReader_setImageListener(self.reader, null_mut());
                AImageReader_delete(self.reader);
            }
            ACameraManager_delete(self.manager);
            drop(Box::from_raw(self.told));
        }
    }
}

/// 来了一张画面。
unsafe extern "C" fn pictured(context: *mut c_void, reader: *mut AImageReader) {
    // SAFETY: `told` 比 `reader` 活得久。
    let told = unsafe { &*context.cast::<Told>() };
    // SAFETY: 拿到的画面用完就还。
    unsafe {
        let mut image = null_mut();
        if AImageReader_acquireNextImage(reader, &mut image) != 0 {
            return;
        }
        let turn = told.count.fetch_add(1, Ordering::Relaxed);
        if turn.is_multiple_of(EVERY)
            && told.watch.free()
            && let Some((side, pixels)) = middle(image)
        {
            told.watch.seen(side, pixels);
        }
        AImage_delete(image);
    }
}

/// 取出正中间的方块，正好是取景框里看得到的那一块。
///
/// # Safety
///
/// `image` 是有效的一张画面。
unsafe fn middle(image: *const AImage) -> Option<(usize, Vec<u8>)> {
    let (mut width, mut height, mut stride, mut data, mut length) = (0, 0, 0, null_mut(), 0);
    // SAFETY: 第 0 层是灰度，一个字节一个点；由调用者保证画面有效。
    let all = unsafe {
        let got = [
            AImage_getWidth(image, &mut width),
            AImage_getHeight(image, &mut height),
            AImage_getPlaneRowStride(image, 0, &mut stride),
            AImage_getPlaneData(image, 0, &mut data, &mut length),
        ];
        if got != [0; 4] || data.is_null() {
            return None;
        }
        slice::from_raw_parts(data, usize::try_from(length).ok()?)
    };
    let [width, height, stride] = [width, height, stride].map(|number| number.max(0) as usize);
    let side = width.min(height);
    let (left, top) = ((width - side) / 2, (height - side) / 2);
    let mut pixels = Vec::with_capacity(side * side);
    for row in top..top + side {
        let from = row * stride + left;
        pixels.extend_from_slice(all.get(from..from + side)?);
    }
    Some((side, pixels))
}

unsafe extern "C" fn disconnected(context: *mut c_void, _device: *mut ACameraDevice) {
    // SAFETY: `told` 比相机活得久。
    unsafe { &*context.cast::<Told>() }.watch.lost();
}

unsafe extern "C" fn broken(context: *mut c_void, _device: *mut ACameraDevice, _error: c_int) {
    // SAFETY: 见上。
    unsafe { &*context.cast::<Told>() }.watch.lost();
}

unsafe extern "C" fn ignored(_context: *mut c_void, _session: *mut ACameraCaptureSession) {}

/// 说明里的一项，没有这一项时为 `None`。
///
/// # Safety
///
/// `about` 有效；返回的内容和它活得一样久。
unsafe fn entry(about: *const ACameraMetadata, tag: u32) -> Option<MetadataEntry> {
    let mut entry = MetadataEntry {
        tag: 0,
        kind: 0,
        count: 0,
        data: null(),
    };
    // SAFETY: 由调用者保证。
    let status = unsafe { ACameraMetadata_getConstEntry(about, tag, &mut entry) };
    (status == 0 && entry.count > 0).then_some(entry)
}

/// # Safety
///
/// 见 [`entry`]。
unsafe fn numbers<'a>(about: *const ACameraMetadata, tag: u32) -> &'a [i32] {
    // SAFETY: 核对过类型。
    match unsafe { entry(about, tag) } {
        Some(entry) if entry.kind == TYPE_INT32 => unsafe {
            slice::from_raw_parts(entry.data.cast(), entry.count as usize)
        },
        _ => &[],
    }
}

/// # Safety
///
/// 见 [`entry`]。
unsafe fn bytes<'a>(about: *const ACameraMetadata, tag: u32) -> &'a [u8] {
    // SAFETY: 核对过类型。
    match unsafe { entry(about, tag) } {
        Some(entry) if entry.kind == TYPE_BYTE => unsafe {
            slice::from_raw_parts(entry.data.cast(), entry.count as usize)
        },
        _ => &[],
    }
}

/// 只有一个值的一项。
///
/// # Safety
///
/// 见 [`entry`]。
unsafe fn first(about: *const ACameraMetadata, tag: u32) -> Option<i32> {
    // SAFETY: 由调用者保证。
    unsafe {
        numbers(about, tag)
            .first()
            .copied()
            .or_else(|| bytes(about, tag).first().map(|&value| i32::from(value)))
    }
}

// 下面照 NDK 的头文件抄（`camera/NdkCamera*.h`、`media/NdkImage*.h`），只抄用到的。

const LENS_FACING: u32 = 0x8_0005;
const LENS_FACING_BACK: i32 = 1;
const SENSOR_ORIENTATION: u32 = 0xe_000e;
const SCALER_AVAILABLE_STREAM_CONFIGURATIONS: u32 = 0xd_000a;
const CONTROL_AF_MODE: u32 = 0x1_0007;
const CONTROL_AF_AVAILABLE_MODES: u32 = 0x1_0017;
const AF_MODE_CONTINUOUS_PICTURE: u8 = 4;
const TYPE_BYTE: u8 = 0;
const TYPE_INT32: u8 = 1;
const TEMPLATE_PREVIEW: c_int = 1;
const FORMAT_PRIVATE: i32 = 0x22;
const FORMAT_YUV_420_888: i32 = 0x23;

macro_rules! opaque {
    ($($name:ident)*) => {
        $(#[repr(C)] pub struct $name { _own: [u8; 0] })*
    };
}
opaque! {
    ACameraCaptureSession ACameraDevice ACameraManager ACameraMetadata ACameraOutputTarget ACaptureRequest
    ACaptureSessionOutput ACaptureSessionOutputContainer AImage AImageReader ANativeWindow
}

#[repr(C)]
struct IdList {
    count: c_int,
    ids: *const *const c_char,
}

#[repr(C)]
struct MetadataEntry {
    tag: u32,
    kind: u8,
    count: u32,
    data: *const c_void,
}

#[repr(C)]
struct DeviceCallbacks {
    context: *mut c_void,
    on_disconnected: Option<unsafe extern "C" fn(*mut c_void, *mut ACameraDevice)>,
    on_error: Option<unsafe extern "C" fn(*mut c_void, *mut ACameraDevice, c_int)>,
}

type SessionCallback = Option<unsafe extern "C" fn(*mut c_void, *mut ACameraCaptureSession)>;

#[repr(C)]
struct SessionCallbacks {
    context: *mut c_void,
    on_closed: SessionCallback,
    on_ready: SessionCallback,
    on_active: SessionCallback,
}

#[repr(C)]
struct ImageListener {
    context: *mut c_void,
    on_image: Option<unsafe extern "C" fn(*mut c_void, *mut AImageReader)>,
}

#[link(name = "android")]
unsafe extern "C" {
    fn ANativeWindow_fromSurface(env: *mut RawEnv, surface: jobject) -> *mut ANativeWindow;
    fn ANativeWindow_release(window: *mut ANativeWindow);
}

#[link(name = "camera2ndk")]
unsafe extern "C" {
    fn ACameraManager_create() -> *mut ACameraManager;
    fn ACameraManager_delete(manager: *mut ACameraManager);
    fn ACameraManager_getCameraIdList(manager: *mut ACameraManager, list: *mut *mut IdList) -> i32;
    fn ACameraManager_deleteCameraIdList(list: *mut IdList);
    fn ACameraManager_getCameraCharacteristics(
        manager: *mut ACameraManager,
        id: *const c_char,
        about: *mut *mut ACameraMetadata,
    ) -> i32;
    fn ACameraManager_openCamera(
        manager: *mut ACameraManager,
        id: *const c_char,
        callbacks: *mut DeviceCallbacks,
        device: *mut *mut ACameraDevice,
    ) -> i32;
    fn ACameraMetadata_getConstEntry(
        about: *const ACameraMetadata,
        tag: u32,
        entry: *mut MetadataEntry,
    ) -> i32;
    fn ACameraMetadata_free(about: *mut ACameraMetadata);
    fn ACameraDevice_close(device: *mut ACameraDevice) -> i32;
    fn ACameraDevice_createCaptureRequest(
        device: *const ACameraDevice,
        template: c_int,
        request: *mut *mut ACaptureRequest,
    ) -> i32;
    fn ACameraDevice_createCaptureSession(
        device: *mut ACameraDevice,
        outputs: *const ACaptureSessionOutputContainer,
        callbacks: *const SessionCallbacks,
        session: *mut *mut ACameraCaptureSession,
    ) -> i32;
    fn ACaptureSessionOutputContainer_create(
        container: *mut *mut ACaptureSessionOutputContainer,
    ) -> i32;
    fn ACaptureSessionOutputContainer_free(container: *mut ACaptureSessionOutputContainer);
    fn ACaptureSessionOutputContainer_add(
        container: *mut ACaptureSessionOutputContainer,
        output: *const ACaptureSessionOutput,
    ) -> i32;
    fn ACaptureSessionOutput_create(
        window: *mut ANativeWindow,
        output: *mut *mut ACaptureSessionOutput,
    ) -> i32;
    fn ACaptureSessionOutput_free(output: *mut ACaptureSessionOutput);
    fn ACameraOutputTarget_create(
        window: *mut ANativeWindow,
        target: *mut *mut ACameraOutputTarget,
    ) -> i32;
    fn ACameraOutputTarget_free(target: *mut ACameraOutputTarget);
    fn ACaptureRequest_addTarget(
        request: *mut ACaptureRequest,
        target: *const ACameraOutputTarget,
    ) -> i32;
    fn ACaptureRequest_setEntry_u8(
        request: *mut ACaptureRequest,
        tag: u32,
        count: u32,
        data: *const u8,
    ) -> i32;
    fn ACaptureRequest_free(request: *mut ACaptureRequest);
    fn ACameraCaptureSession_setRepeatingRequest(
        session: *mut ACameraCaptureSession,
        callbacks: *mut c_void,
        count: c_int,
        requests: *mut *mut ACaptureRequest,
        sequence: *mut c_int,
    ) -> i32;
    fn ACameraCaptureSession_stopRepeating(session: *mut ACameraCaptureSession) -> i32;
    fn ACameraCaptureSession_close(session: *mut ACameraCaptureSession);
}

#[link(name = "mediandk")]
unsafe extern "C" {
    fn AImageReader_new(
        width: i32,
        height: i32,
        format: i32,
        most: i32,
        reader: *mut *mut AImageReader,
    ) -> i32;
    fn AImageReader_delete(reader: *mut AImageReader);
    fn AImageReader_getWindow(reader: *mut AImageReader, window: *mut *mut ANativeWindow) -> i32;
    fn AImageReader_setImageListener(
        reader: *mut AImageReader,
        listener: *mut ImageListener,
    ) -> i32;
    fn AImageReader_acquireNextImage(reader: *mut AImageReader, image: *mut *mut AImage) -> i32;
    fn AImage_delete(image: *mut AImage);
    fn AImage_getWidth(image: *const AImage, width: *mut i32) -> i32;
    fn AImage_getHeight(image: *const AImage, height: *mut i32) -> i32;
    fn AImage_getPlaneRowStride(image: *const AImage, plane: c_int, stride: *mut i32) -> i32;
    fn AImage_getPlaneData(
        image: *const AImage,
        plane: c_int,
        data: *mut *mut u8,
        length: *mut c_int,
    ) -> i32;
}
