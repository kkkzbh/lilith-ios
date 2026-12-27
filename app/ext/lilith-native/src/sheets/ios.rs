//! 见上一层：iPhone 上系统的几页。

use std::{
    cell::RefCell,
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU32, Ordering},
    },
};

use block2::RcBlock;
use nsh_core::{element::NodeRef, picker::PickRequest, platform::file_mime_type, prelude::*};
use nsh_platform_ios::{native_view, prepare_image, presenting_controller};
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::{Allocated, Retained},
    runtime::{AnyClass, AnyObject, Bool, NSObject, NSObjectProtocol},
};
use objc2_foundation::{NSArray, NSDictionary, NSError, NSItemProvider, NSNumber, NSString, NSURL};
use objc2_ui_kit::{
    UIApplication, UIApplicationOpenURLOptionUniversalLinksOnly, UIView, UIViewController,
};
use tokio::sync::oneshot::{self, Sender};

use super::{Loaded, Picked, coming, tray};

// 这三个框架没有 iOS 上的绑定，按文档直接叫
#[link(name = "PhotosUI", kind = "framework")]
unsafe extern "C" {}
#[link(name = "QuickLook", kind = "framework")]
unsafe extern "C" {}
#[link(name = "SafariServices", kind = "framework")]
unsafe extern "C" {}

const COVERED: &str = "现在打不开，先关掉上面那一页";

/// `PHPickerConfigurationAssetRepresentationModeCurrent`：图库里存的是什么就给什么。
const CURRENT: isize = 1;
/// `PHPickerConfigurationSelectionOrdered`：标上先后。
const ORDERED: isize = 1;

/// 照片缩到这么大，看得清，几百 KB。
const PHOTO_EDGE: i32 = 2048;
const PHOTO_QUALITY: f32 = 0.85;

/// 在主线程上做，`run` 里能拿到盖在哪一页上面。
async fn over<T: Send + 'static>(
    run: impl FnOnce(MainThreadMarker, Retained<UIViewController>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let done = run_on_main_thread(move || {
        let mtm = MainThreadMarker::new().ok_or(COVERED)?;
        let top = presenting_controller(mtm).ok_or(COVERED)?;
        run(mtm, top)
    });
    done.await.map_err(|error| error.to_string())?
}

// ---- 看文件 ----

pub async fn view(path: String, from: Option<NodeRef>) -> Result<(), String> {
    over(move |mtm, top| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
        let from = from.and_then(|from| native_view(mtm, from.0));
        let class = AnyClass::get(c"QLPreviewController").ok_or("系统没有看文件的那一页")?;
        let viewing = Viewing::alloc(mtm).set_ivars(ViewingIvars { url, from });
        // SAFETY: 文档里的初始化和属性；它不留着数据源和代理，由 `VIEWING` 留到关掉。
        let controller: Retained<UIViewController> = unsafe {
            let viewing: Retained<Viewing> = msg_send![super(viewing), init];
            let blank: Allocated<AnyObject> = msg_send![class, alloc];
            let controller: Retained<AnyObject> = msg_send![blank, init];
            let _: () = msg_send![&controller, setDataSource: &*viewing];
            let _: () = msg_send![&controller, setDelegate: &*viewing];
            VIEWING.set(Some(viewing));
            Retained::cast_unchecked(controller)
        };
        top.presentViewController_animated_completion(&controller, true, None);
        Ok(())
    })
    .await
}

thread_local! {
    static VIEWING: RefCell<Option<Retained<Viewing>>> = const { RefCell::new(None) };
    static CHOOSING: RefCell<Option<Retained<Choosing>>> = const { RefCell::new(None) };
}

struct ViewingIvars {
    url: Retained<NSURL>,
    from: Option<Retained<UIView>>,
}

define_class!(
    /// 告诉看文件的那一页看哪个、从哪里放大出来。
    // SAFETY: 父类没有要求；没有析构。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ViewingIvars]
    struct Viewing;

    unsafe impl NSObjectProtocol for Viewing {}

    impl Viewing {
        #[unsafe(method(numberOfPreviewItemsInPreviewController:))]
        fn count(&self, _controller: &AnyObject) -> isize {
            1
        }

        #[unsafe(method_id(previewController:previewItemAtIndex:))]
        fn item(&self, _controller: &AnyObject, _index: isize) -> Retained<NSURL> {
            self.ivars().url.clone()
        }

        #[unsafe(method_id(previewController:transitionViewForPreviewItem:))]
        fn from(&self, _controller: &AnyObject, _item: &AnyObject) -> Option<Retained<UIView>> {
            // 打开以后那一行可能已经滚走了
            let from = self.ivars().from.clone();
            from.filter(|view| view.window().is_some())
        }

        #[unsafe(method(previewControllerDidDismiss:))]
        fn dismissed(&self, _controller: &AnyObject) {
            VIEWING.set(None);
        }
    }
);

// ---- 看网页 ----

pub async fn browse(url: String) -> Result<(), String> {
    let given = {
        let (tell, given) = oneshot::channel();
        let url = url.clone();
        over(move |mtm, _| {
            let url = NSURL::URLWithString(&NSString::from_str(&url)).ok_or("网址不对")?;
            let once = Mutex::new(Some(tell));
            let answered = RcBlock::new(move |given: Bool| {
                if let Some(tell) = once.lock().ok().and_then(|mut one| one.take()) {
                    let _ = tell.send(given.as_bool());
                }
            });
            // SAFETY: 选项的值照文档是一个真假。
            unsafe {
                let only = NSDictionary::from_slices(
                    &[UIApplicationOpenURLOptionUniversalLinksOnly],
                    &[NSNumber::new_bool(true).as_ref() as &AnyObject],
                );
                UIApplication::sharedApplication(mtm).openURL_options_completionHandler(
                    &url,
                    &only,
                    Some(&answered),
                );
            }
            Ok(())
        })
        .await?;
        given
    };
    if given.await.unwrap_or(false) {
        return Ok(());
    }
    over(move |_, top| {
        let url = NSURL::URLWithString(&NSString::from_str(&url)).ok_or("网址不对")?;
        // 它只认这两种，别的会让 App 崩掉
        let scheme = url.scheme().map(|scheme| scheme.to_string().to_lowercase());
        if !matches!(scheme.as_deref(), Some("http" | "https")) {
            return Err("只能打开网页".into());
        }
        let class = AnyClass::get(c"SFSafariViewController").ok_or("系统没有看网页的那一页")?;
        // SAFETY: 文档里的初始化，网址的种类看过了。
        let page: Retained<UIViewController> = unsafe {
            let blank: Allocated<AnyObject> = msg_send![class, alloc];
            let page: Retained<AnyObject> = msg_send![blank, initWithURL: &*url];
            Retained::cast_unchecked(page)
        };
        top.presentViewController_animated_completion(&page, true, None);
        Ok(())
    })
    .await
}

// ---- 从图库里挑 ----

pub async fn gallery(most: u32) -> Result<Vec<Picked>, String> {
    // 取的时候在系统的线程上，那里不知道 App 的目录在哪
    let shelf = tray();
    let picked = {
        let (tell, picked) = oneshot::channel();
        over(move |mtm, top| {
            let choosing = Choosing::alloc(mtm).set_ivars(ChoosingIvars {
                tell: RefCell::new(Some(tell)),
                shelf,
            });
            let (Some(setup), Some(filter), Some(picker)) = (
                AnyClass::get(c"PHPickerConfiguration"),
                AnyClass::get(c"PHPickerFilter"),
                AnyClass::get(c"PHPickerViewController"),
            ) else {
                return Err("系统没有照片图库".into());
            };
            // SAFETY: 文档里的配置；代理由 `CHOOSING` 留到关掉。
            let picker = unsafe {
                let choosing: Retained<Choosing> = msg_send![super(choosing), init];
                let setup: Retained<AnyObject> = msg_send![setup, new];
                let _: () = msg_send![&setup, setSelectionLimit: most as isize];
                // 视频要原来的：转一遍又慢又大。照片取回来以后自己转
                let _: () = msg_send![&setup, setPreferredAssetRepresentationMode: CURRENT];
                let _: () = msg_send![&setup, setSelection: ORDERED];
                let photos: Retained<AnyObject> = msg_send![filter, imagesFilter];
                let videos: Retained<AnyObject> = msg_send![filter, videosFilter];
                let kinds = NSArray::from_retained_slice(&[photos, videos]);
                let kinds: Retained<AnyObject> =
                    msg_send![filter, anyFilterMatchingSubfilters: &*kinds];
                let _: () = msg_send![&setup, setFilter: &*kinds];
                let blank: Allocated<AnyObject> = msg_send![picker, alloc];
                let picker: Retained<AnyObject> = msg_send![blank, initWithConfiguration: &*setup];
                let picker: Retained<UIViewController> = Retained::cast_unchecked(picker);
                let _: () = msg_send![&picker, setDelegate: &*choosing];
                if let Some(sheet) = picker.presentationController() {
                    let _: () = msg_send![&sheet, setDelegate: &*choosing];
                }
                CHOOSING.set(Some(choosing));
                picker
            };
            top.presentViewController_animated_completion(&picker, true, None);
            Ok(())
        })
        .await?;
        picked
    };
    Ok(picked.await.unwrap_or_default())
}

struct ChoosingIvars {
    tell: RefCell<Option<Sender<Vec<Picked>>>>,
    /// 取好的放在哪里。
    shelf: PathBuf,
}

define_class!(
    /// 听对方挑了哪几个。
    // SAFETY: 父类没有要求；没有析构。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ChoosingIvars]
    struct Choosing;

    unsafe impl NSObjectProtocol for Choosing {}

    impl Choosing {
        #[unsafe(method(picker:didFinishPicking:))]
        fn finished(&self, picker: &UIViewController, results: &NSArray<AnyObject>) {
            picker.dismissViewControllerAnimated_completion(true, None);
            let shelf = &self.ivars().shelf;
            self.tell(results.iter().map(|one| begin(&one, shelf)).collect());
        }

        /// 往下一划关掉的，不会再说挑了什么。
        #[unsafe(method(presentationControllerDidDismiss:))]
        fn dismissed(&self, _controller: &AnyObject) {
            self.tell(Vec::new());
        }
    }
);

impl Choosing {
    fn tell(&self, picked: Vec<Picked>) {
        if let Some(tell) = self.ivars().tell.take() {
            let _ = tell.send(picked);
        }
        CHOOSING.set(None);
    }
}

/// 开始取挑中的一个。
fn begin(result: &AnyObject, shelf: &Path) -> Picked {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let id = COUNT.fetch_add(1, Ordering::Relaxed);
    let (tell, one) = oneshot::channel();
    coming().get_or_insert_default().insert(id, one);
    // SAFETY: 文档里的属性。
    let item: Retained<NSItemProvider> = unsafe { msg_send![result, itemProvider] };
    let name = item.suggestedName().map(|name| name.to_string());
    let name = name.unwrap_or_default();
    let movie = NSString::from_str("public.movie");
    let video = item.hasItemConformingToTypeIdentifier(&movie);
    let to = shelf.join(id.to_string());
    load(&item, to, name.clone(), video, tell);
    Picked { id, name, video }
}

fn load(
    item: &NSItemProvider,
    to: PathBuf,
    name: String,
    video: bool,
    tell: Sender<Result<Loaded, String>>,
) {
    let kind = NSString::from_str(if video {
        "public.movie"
    } else {
        "public.image"
    });
    let once = Mutex::new(Some(tell));
    let got = RcBlock::new(move |url: *mut NSURL, error: *mut NSError| {
        // SAFETY: 系统给的，没有时是空的。
        let (url, error) = unsafe { (url.as_ref(), error.as_ref()) };
        let from = url.and_then(|url| url.path()).map(|path| path.to_string());
        // 这里一返回，系统就把它给的那一份删掉
        let loaded = match from {
            Some(from) => take(Path::new(&from), &to, &name, video),
            None => Err(error.map_or_else(
                || "没有取到".into(),
                |error| error.localizedDescription().to_string(),
            )),
        };
        if let Some(tell) = once.lock().ok().and_then(|mut one| one.take()) {
            let _ = tell.send(loaded);
        }
    });
    // SAFETY: 块在系统的线程上叫一次，里面的东西都能换线程用。
    unsafe { item.loadFileRepresentationForTypeIdentifier_completionHandler(&kind, &got) };
}

/// 把系统给的一份留在 `to`：视频直接挪走，照片缩小、转成到处都打得开的格式。
fn take(from: &Path, to: &Path, name: &str, video: bool) -> Result<Loaded, String> {
    let extension = from.extension().and_then(|one| one.to_str());
    let extension = extension.unwrap_or(if video { "mov" } else { "jpg" });
    let stem = if name.is_empty() { "未命名" } else { name };
    let mut name = format!("{stem}.{}", extension.to_lowercase());
    let mut mime = file_mime_type(&name).to_owned();
    let shelf = to.parent().expect("a file in the tray");
    fs::create_dir_all(shelf).map_err(|error| error.to_string())?;
    if video {
        keep(from, to)?;
    } else {
        let content = fs::read(from).map_err(|error| error.to_string())?;
        let mut wanted = PickRequest::default();
        wanted.max_dimension = Some(DevicePixels(PHOTO_EDGE));
        wanted.quality = Some(Percentage(PHOTO_QUALITY));
        let photo = prepare_image(content, &name, &wanted).ok_or("这张照片打不开")?;
        fs::write(to, &*photo.data).map_err(|error| error.to_string())?;
        name = photo.name;
        mime = photo.mime;
    }
    Ok(Loaded {
        path: to.to_string_lossy().into_owned(),
        name,
        mime,
    })
}

/// 同一块盘上挪一下就行，不在就抄一份。
fn keep(from: &Path, to: &Path) -> Result<(), String> {
    fs::rename(from, to)
        .or_else(|_| fs::copy(from, to).map(drop))
        .map_err(|error| error.to_string())
}
