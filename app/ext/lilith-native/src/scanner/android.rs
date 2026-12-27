//! 安卓上的扫码。相机的画面直接进 `TextureView`，灰度的一路在自己的线程上认二维码；开关相机要等硬件，也都在那个
//! 线程上。画面不在的时候（App 到了后台、离开这一页）相机一定关着。

use std::{
    pin::pin,
    rc::Rc,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, Sender, channel},
    },
    task::{Context, Poll, Wake, Waker},
    thread::{self, Thread},
};

use nsh::{
    ComponentContext, Components, NativeComponent,
    jni::{
        JNIEnv,
        errors::Result as Java,
        objects::{GlobalRef, JObject, JObjectArray, JValue},
    },
    permissions::{self, Permission},
    proxy::{self, Proxy},
    with_env,
};
use serde_json::{Value, json};

use super::{
    camera::{self, Camera, Lens, Refused, Watch, Window},
    code,
    fit::fit,
};

const PERMISSION: &str = "android.permission.CAMERA";

pub fn register(components: &Components) {
    components.register(
        "lilith.scanner",
        Rc::new(|context: ComponentContext| -> Box<dyn NativeComponent> {
            Box::new(Scanner::new(&context).expect("a TextureView"))
        }),
    );
}

/// 告诉相机线程的事。
enum Word {
    /// 有地方画了，带着 Java 的 `SurfaceTexture`。
    Show(GlobalRef),
    /// 画的地方要收走，关了相机再还给系统。
    Hide(GlobalRef),
    /// 拍到一张，正中间的方块。
    Seen(usize, Vec<u8>),
    /// 第几次打开的相机被系统收走了。
    Lost(u32),
    End,
}

struct Scanner {
    view: GlobalRef,
    /// 系统的 `DisplayManager`，屏幕转了由它说。
    displays: GlobalRef,
    ears: Proxy,
    words: Sender<Word>,
    over: Arc<AtomicBool>,
}

impl Scanner {
    fn new(context: &ComponentContext) -> Java<Self> {
        let (words, said) = channel();
        let over = Arc::<AtomicBool>::default();
        let lens = Arc::<Mutex<Option<Lens>>>::default();
        let (view, displays, ears) = context.with_env(|env| {
            let android = context.android_context().as_obj();
            let view = env.new_object(
                "android/view/TextureView",
                "(Landroid/content/Context;)V",
                &[JValue::Object(android)],
            )?;
            let view = env.new_global_ref(view)?;
            let ears = listen(env, view.clone(), lens.clone(), words.clone())?;
            env.call_method(
                &view,
                "setSurfaceTextureListener",
                "(Landroid/view/TextureView$SurfaceTextureListener;)V",
                &[JValue::Object(ears.as_obj())],
            )?;
            let name = env.new_string("display")?;
            let displays = env
                .call_method(
                    android,
                    "getSystemService",
                    "(Ljava/lang/String;)Ljava/lang/Object;",
                    &[JValue::Object(&name)],
                )?
                .l()?;
            env.call_method(
                &displays,
                "registerDisplayListener",
                "(Landroid/hardware/display/DisplayManager$DisplayListener;Landroid/os/Handler;)V",
                &[
                    JValue::Object(ears.as_obj()),
                    JValue::Object(&JObject::null()),
                ],
            )?;
            Ok((view, env.new_global_ref(displays)?, ears))
        })?;
        let refit = env_object(&ears)?;
        let mut operator = Operator {
            context: context.clone(),
            view: view.clone(),
            refit,
            lens,
            words: words.clone(),
            busy: Arc::default(),
            opened: 0,
        };
        let done = over.clone();
        thread::Builder::new()
            .name("lilith-scanner".into())
            .spawn(move || operator.run(&said, &done))
            .expect("a thread for the camera");
        Ok(Self {
            view,
            displays,
            ears,
            words,
            over,
        })
    }
}

fn env_object(proxy: &Proxy) -> Java<GlobalRef> {
    with_env(|env| env.new_global_ref(proxy.as_obj()))
}

/// 听画面的来去、屏幕的转动；它自己也是一件可以交给界面线程做的事：重新摆一次画面。
fn listen(
    env: &mut JNIEnv<'_>,
    view: GlobalRef,
    lens: Arc<Mutex<Option<Lens>>>,
    words: Sender<Word>,
) -> Java<Proxy> {
    let interfaces = [
        "android.view.TextureView$SurfaceTextureListener",
        "android.hardware.display.DisplayManager$DisplayListener",
        "java.lang.Runnable",
    ];
    proxy::implement(env, &interfaces, move |env, method, args| {
        match method {
            "onSurfaceTextureAvailable" => {
                let _ = words.send(Word::Show(texture(env, args)?));
            }
            "onSurfaceTextureDestroyed" => {
                let _ = words.send(Word::Hide(texture(env, args)?));
                // 还在往里画，等相机关了由那边还
                let ours = env.new_object("java/lang/Boolean", "(Z)V", &[JValue::Bool(0)])?;
                return env.new_global_ref(ours).map(Some);
            }
            "onSurfaceTextureSizeChanged" | "onDisplayChanged" | "run" => {
                let lens = lens.lock().unwrap_or_else(PoisonError::into_inner).clone();
                if let Some(lens) = lens {
                    place(env, &view, &lens)?;
                }
            }
            _ => {}
        }
        Ok(None)
    })
}

fn texture(env: &mut JNIEnv<'_>, args: &JObjectArray<'_>) -> Java<GlobalRef> {
    let texture = env.get_object_array_element(args, 0)?;
    env.new_global_ref(texture)
}

/// 让画面立着、铺满取景框。只能在界面线程上做。
fn place(env: &mut JNIEnv<'_>, view: &GlobalRef, lens: &Lens) -> Java<()> {
    let display = env
        .call_method(view, "getDisplay", "()Landroid/view/Display;", &[])?
        .l()?;
    if display.is_null() {
        return Ok(());
    }
    let turned = env.call_method(&display, "getRotation", "()I", &[])?.i()?;
    let width = env.call_method(view, "getWidth", "()I", &[])?.i()?;
    let height = env.call_method(view, "getHeight", "()I", &[])?.i()?;
    if width == 0 || height == 0 {
        return Ok(());
    }
    let fitted = fit(
        [width as f32, height as f32],
        [lens.width as f32, lens.height as f32],
        lens.sensor,
        turned,
    );
    let values = env.new_float_array(9)?;
    env.set_float_array_region(&values, 0, &fitted)?;
    let matrix = env.new_object("android/graphics/Matrix", "()V", &[])?;
    env.call_method(&matrix, "setValues", "([F)V", &[JValue::Object(&values)])?;
    env.call_method(
        view,
        "setTransform",
        "(Landroid/graphics/Matrix;)V",
        &[JValue::Object(&matrix)],
    )?
    .v()
}

impl NativeComponent for Scanner {
    fn view(&self) -> &GlobalRef {
        &self.view
    }

    fn set_prop(&mut self, _env: &mut JNIEnv<'_>, _name: &str, _value: Option<&Value>) {}

    fn destroy(&mut self, env: &mut JNIEnv<'_>) {
        // 先不再听，再丢掉听的人：视图离开窗口时还会叫它一次
        let _ = env.call_method(
            &self.view,
            "setSurfaceTextureListener",
            "(Landroid/view/TextureView$SurfaceTextureListener;)V",
            &[JValue::Object(&JObject::null())],
        );
        let _ = env.call_method(
            &self.displays,
            "unregisterDisplayListener",
            "(Landroid/hardware/display/DisplayManager$DisplayListener;)V",
            &[JValue::Object(self.ears.as_obj())],
        );
    }
}

impl Drop for Scanner {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Release);
        let _ = self.words.send(Word::End);
    }
}

/// 管着相机的那个线程。
struct Operator {
    context: ComponentContext,
    view: GlobalRef,
    /// 交给界面线程，画面就重新摆一次。
    refit: GlobalRef,
    lens: Arc<Mutex<Option<Lens>>>,
    words: Sender<Word>,
    /// 手里有一张还没认完。
    busy: Arc<AtomicBool>,
    opened: u32,
}

impl Operator {
    fn run(&mut self, said: &Receiver<Word>, over: &AtomicBool) {
        if let Err(refused) = allowed() {
            return self.fail(&refused);
        }
        let mut camera: Option<Camera> = None;
        for word in said {
            match word {
                // 对方回答之前就离开了这一页，不用再开相机
                Word::Show(_) if over.load(Ordering::Acquire) => {}
                Word::Show(texture) => {
                    camera = None;
                    match self.open(&texture) {
                        Ok(opened) => camera = opened,
                        Err(problem) => self.fail(&problem),
                    }
                }
                Word::Hide(texture) => {
                    camera = None;
                    let _ = with_env(|env| env.call_method(&texture, "release", "()V", &[])?.v());
                }
                Word::Seen(side, pixels) => {
                    for text in code::read(side, &pixels) {
                        self.context.emit("code", json!({ "text": text }));
                    }
                    self.busy.store(false, Ordering::Release);
                }
                Word::Lost(which) if which == self.opened && camera.take().is_some() => {
                    self.fail(&Problem::other("相机被别的 App 占用了"));
                }
                Word::Lost(_) => {}
                Word::End => break,
            }
        }
    }

    /// 打开相机往 `texture` 里画；画面刚好又被收走时为 `None`，系统会再给。
    fn open(&mut self, texture: &GlobalRef) -> Result<Option<Camera>, Problem> {
        let known = self.lens().clone();
        let lens = match known {
            Some(lens) => lens,
            None => camera::find()?.ok_or_else(|| Problem::other("这台设备没有相机"))?,
        };
        let window = with_env(|env| {
            env.call_method(
                texture,
                "setDefaultBufferSize",
                "(II)V",
                &[JValue::Int(lens.width), JValue::Int(lens.height)],
            )?;
            let surface = env.new_object(
                "android/view/Surface",
                "(Landroid/graphics/SurfaceTexture;)V",
                &[JValue::Object(texture.as_obj())],
            )?;
            let window = Window::of(env, &surface);
            // 窗口自己留着一次引用，Java 这边的可以先还
            env.call_method(&surface, "release", "()V", &[])?;
            Ok(window)
        });
        let Ok(Some(window)) = window else {
            return Ok(None);
        };
        self.opened += 1;
        self.busy.store(false, Ordering::Release);
        let watcher = Watcher {
            words: self.words.clone(),
            busy: self.busy.clone(),
            which: self.opened,
        };
        *self.lens() = Some(lens.clone());
        let _ = with_env(|env| {
            env.call_method(
                &self.view,
                "post",
                "(Ljava/lang/Runnable;)Z",
                &[JValue::Object(self.refit.as_obj())],
            )
            .map(drop)
        });
        Ok(Some(Camera::open(&lens, window, Box::new(watcher))?))
    }

    fn lens(&self) -> std::sync::MutexGuard<'_, Option<Lens>> {
        self.lens.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn fail(&self, problem: &Problem) {
        let Problem { denied, message } = problem;
        self.context
            .emit("failed", json!({ "denied": denied, "message": message }));
    }
}

struct Watcher {
    words: Sender<Word>,
    busy: Arc<AtomicBool>,
    which: u32,
}

impl Watch for Watcher {
    fn free(&self) -> bool {
        !self.busy.load(Ordering::Acquire)
    }

    fn seen(&self, side: usize, pixels: Vec<u8>) {
        self.busy.store(true, Ordering::Release);
        let _ = self.words.send(Word::Seen(side, pixels));
    }

    fn lost(&self) {
        let _ = self.words.send(Word::Lost(self.which));
    }
}

/// 相机用不了的原因。
struct Problem {
    denied: bool,
    message: String,
}

impl Problem {
    fn denied() -> Self {
        Self {
            denied: true,
            message: "没有允许使用相机".into(),
        }
    }

    fn other(message: &str) -> Self {
        Self {
            denied: false,
            message: message.into(),
        }
    }
}

impl From<Refused> for Problem {
    fn from(refused: Refused) -> Self {
        if refused == Refused::DENIED {
            Self::denied()
        } else {
            Self::other(&format!("相机现在用不了（{}）", refused.0))
        }
    }
}

/// 问过对方能不能用相机，等到回答为止。
fn allowed() -> Result<(), Problem> {
    let wrong = |error: permissions::PermissionError| Problem::other(&error.to_string());
    let answer = match permissions::state(PERMISSION).map_err(wrong)? {
        Permission::Default => wait(permissions::request(&[PERMISSION])).map_err(wrong)?[0],
        known => known,
    };
    match answer {
        Permission::Granted => Ok(()),
        _ => Err(Problem::denied()),
    }
}

/// 在这个线程上等到结果。
fn wait<T>(future: impl Future<Output = T>) -> T {
    struct Unpark(Thread);
    impl Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Waker::from(Arc::new(Unpark(thread::current())));
    let mut context = Context::from_waker(&waker);
    let mut future = pin!(future);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        thread::park();
    }
}
