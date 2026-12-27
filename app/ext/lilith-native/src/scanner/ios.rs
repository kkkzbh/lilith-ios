//! iOS 上的扫码：画面和认二维码都由系统做。

use std::rc::Rc;

use block2::RcBlock;
use dispatch2::{DispatchQueue, DispatchQueueGlobalPriority, GlobalQueueIdentifier};
use nsh_platform_ios::{ComponentContext, Components, NativeComponent};
use objc2::{
    AnyThread, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::{Retained, Weak},
    runtime::{AnyClass, Bool, NSObject, NSObjectProtocol, ProtocolObject},
};
use objc2_av_foundation::{
    AVAuthorizationStatus, AVCaptureConnection, AVCaptureDevice, AVCaptureDeviceInput,
    AVCaptureMetadataOutput, AVCaptureMetadataOutputObjectsDelegate, AVCaptureOutput,
    AVCaptureSession, AVCaptureVideoPreviewLayer, AVLayerVideoGravityResizeAspectFill,
    AVMediaTypeVideo, AVMetadataMachineReadableCodeObject, AVMetadataObject,
    AVMetadataObjectTypeQRCode,
};
use objc2_foundation::NSArray;
use objc2_ui_kit::UIView;
use serde_json::{Value, json};

pub fn register(components: &Components) {
    components.register(
        "lilith.scanner",
        Rc::new(|context: ComponentContext| -> Box<dyn NativeComponent> {
            Box::new(Scanner::new(context))
        }),
    );
}

define_class!(
    /// 相机画面铺满的视图。
    #[unsafe(super(UIView))]
    #[thread_kind = MainThreadOnly]
    #[name = "LilithScannerView"]
    struct PreviewView;

    impl PreviewView {
        #[unsafe(method(layerClass))]
        fn layer_class() -> &'static AnyClass {
            AVCaptureVideoPreviewLayer::class()
        }
    }
);

impl PreviewView {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        // SAFETY: `UIView` 的 `init`。
        unsafe { msg_send![Self::alloc(mtm), init] }
    }

    fn preview(&self) -> Retained<AVCaptureVideoPreviewLayer> {
        // SAFETY: `layerClass` 定了它是这个类。
        unsafe { msg_send![self, layer] }
    }
}

define_class!(
    /// 认出二维码时系统叫它。
    #[unsafe(super(NSObject))]
    #[name = "LilithScannerReader"]
    #[ivars = ComponentContext]
    struct Reader;

    unsafe impl NSObjectProtocol for Reader {}

    unsafe impl AVCaptureMetadataOutputObjectsDelegate for Reader {
        #[unsafe(method(captureOutput:didOutputMetadataObjects:fromConnection:))]
        fn read(
            &self,
            _output: &AVCaptureOutput,
            objects: &NSArray<AVMetadataObject>,
            _connection: &AVCaptureConnection,
        ) {
            for object in objects {
                let Some(code) = object.downcast_ref::<AVMetadataMachineReadableCodeObject>()
                else {
                    continue;
                };
                // SAFETY: 只读的属性。
                if let Some(text) = unsafe { code.stringValue() } {
                    self.ivars()
                        .emit("code", json!({ "text": text.to_string() }));
                }
            }
        }
    }
);

impl Reader {
    fn new(context: ComponentContext) -> Retained<Self> {
        let reader = Self::alloc().set_ivars(context);
        // SAFETY: `NSObject` 的 `init`。
        unsafe { msg_send![super(reader), init] }
    }
}

/// 开关相机要等硬件，不能占着主线程。
struct Session(Retained<AVCaptureSession>);

// SAFETY: 苹果的文档让 `startRunning` 和 `stopRunning` 在后台队列里调用；配置只在开始之前做一次。
unsafe impl Send for Session {}

impl Session {
    fn run(&self, on: bool) {
        let session = Session(self.0.clone());
        let queue = DispatchQueue::global_queue(GlobalQueueIdentifier::Priority(
            DispatchQueueGlobalPriority::High,
        ));
        queue.exec_async(move || {
            let session = session;
            // SAFETY: 见上。
            unsafe {
                if on {
                    session.0.startRunning();
                } else {
                    session.0.stopRunning();
                }
            }
        });
    }
}

struct Scanner {
    view: Retained<PreviewView>,
    session: Session,
    /// 系统只弱引用它，要由这里留着。
    reader: Retained<Reader>,
}

impl Scanner {
    fn new(context: ComponentContext) -> Self {
        let mtm = MainThreadMarker::new().expect("components are made on the main thread");
        let view = PreviewView::new(mtm);
        let reader = Reader::new(context.clone());
        // SAFETY: 新建一个会话。
        let session = unsafe { AVCaptureSession::new() };
        // SAFETY: 主线程上改自己的图层。
        unsafe {
            let preview = view.preview();
            preview.setSession(Some(&session));
            if let Some(fill) = AVLayerVideoGravityResizeAspectFill {
                preview.setVideoGravity(fill);
            }
        }
        let scanner = Self {
            view,
            session: Session(session),
            reader: reader.clone(),
        };
        let start = {
            let session = scanner.session.0.clone();
            let view = Weak::from_retained(&scanner.view);
            move || {
                // 对方回答之前就离开了这一页，不用再开相机
                if view.load().is_none() {
                    return;
                }
                match configure(&session, &reader) {
                    Ok(()) => Session(session.clone()).run(true),
                    Err(reason) => fail(&context, false, &reason),
                }
            }
        };
        ask(start, scanner.reader.ivars().clone());
        scanner
    }
}

fn fail(context: &ComponentContext, denied: bool, message: &str) {
    context.emit("failed", json!({ "denied": denied, "message": message }));
}

/// 问过对方能不能用相机，允许了就在主线程上 `start`。
fn ask(start: impl Fn() + 'static, context: ComponentContext) {
    // SAFETY: 系统的常量。
    let Some(video) = (unsafe { AVMediaTypeVideo }) else {
        return fail(&context, false, "这台设备没有相机");
    };
    // SAFETY: 系统文档里的类方法。
    match unsafe { AVCaptureDevice::authorizationStatusForMediaType(video) } {
        AVAuthorizationStatus::Authorized => start(),
        AVAuthorizationStatus::NotDetermined => {
            let start = dispatch2::MainThreadBound::new(
                start,
                MainThreadMarker::new().expect("components are made on the main thread"),
            );
            let start = std::sync::Arc::new(start);
            let answered = RcBlock::new(move |granted: Bool| {
                let (start, context) = (start.clone(), context.clone());
                DispatchQueue::main().exec_async(move || {
                    let mtm = MainThreadMarker::new().expect("the main queue");
                    if granted.as_bool() {
                        start.get(mtm)();
                    } else {
                        fail(&context, true, "没有允许使用相机");
                    }
                });
            });
            // SAFETY: 系统文档里的类方法，回答一次。
            unsafe {
                AVCaptureDevice::requestAccessForMediaType_completionHandler(video, &answered);
            }
        }
        _ => fail(&context, true, "没有允许使用相机"),
    }
}

/// 接上后置相机，只认二维码。
fn configure(session: &AVCaptureSession, reader: &Reader) -> Result<(), String> {
    // SAFETY: 会话还没开始，在主线程上配置一次。
    unsafe {
        let video = AVMediaTypeVideo.ok_or("这台设备没有相机")?;
        let camera =
            AVCaptureDevice::defaultDeviceWithMediaType(video).ok_or("这台设备没有相机")?;
        let input = AVCaptureDeviceInput::deviceInputWithDevice_error(&camera)
            .map_err(|error| error.localizedDescription().to_string())?;
        let output = AVCaptureMetadataOutput::new();
        if !session.canAddInput(&input) || !session.canAddOutput(&output) {
            return Err("相机现在用不了".into());
        }
        session.addInput(&input);
        session.addOutput(&output);
        output.setMetadataObjectsDelegate_queue(
            Some(ProtocolObject::from_ref(reader)),
            Some(DispatchQueue::main()),
        );
        output.setMetadataObjectTypes(Some(&NSArray::from_slice(&[AVMetadataObjectTypeQRCode])));
    }
    Ok(())
}

impl NativeComponent for Scanner {
    fn view(&self) -> &UIView {
        &self.view
    }

    fn set_prop(&mut self, _name: &str, _value: Option<&Value>) {}
}

impl Drop for Scanner {
    fn drop(&mut self) {
        self.session.run(false);
    }
}
