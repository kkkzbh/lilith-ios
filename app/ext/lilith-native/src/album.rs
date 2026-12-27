//! 系统的相册：只往里存，不看里面有什么。iPhone 上有；别的系统上如实说没有。

use std::path::PathBuf;

/// 把 `path` 存进相册，`video` 是不是视频。第一次存时系统会先问对方。
#[cfg(not(target_os = "ios"))]
pub async fn keep(_path: PathBuf, _video: bool) -> Result<(), String> {
    Err("这台设备上存不进相册".into())
}

#[cfg(target_os = "ios")]
pub async fn keep(path: PathBuf, video: bool) -> Result<(), String> {
    if !ios::allowed().await {
        return Err("没有允许存进相册，可以在系统设置里打开".into());
    }
    ios::add(path, video).await
}

#[cfg(target_os = "ios")]
mod ios {
    use std::{
        path::{Path, PathBuf},
        sync::Mutex,
    };

    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString, NSURL};
    use objc2_photos::{
        PHAccessLevel, PHAssetCreationRequest, PHAssetResourceType, PHAuthorizationStatus,
        PHPhotoLibrary,
    };
    use tokio::sync::oneshot::{self, Sender};

    /// 系统答一次，答案交给等着的那边。
    struct Once<T>(Mutex<Option<Sender<T>>>);

    impl<T> Once<T> {
        fn new(answer: Sender<T>) -> Self {
            Self(Mutex::new(Some(answer)))
        }

        fn tell(&self, answer: T) {
            if let Some(waiting) = self.0.lock().ok().and_then(|mut one| one.take()) {
                let _ = waiting.send(answer);
            }
        }
    }

    pub async fn allowed() -> bool {
        let answer = {
            let (tell, answer) = oneshot::channel();
            let once = Once::new(tell);
            let answered = RcBlock::new(move |status: PHAuthorizationStatus| {
                once.tell(matches!(
                    status,
                    PHAuthorizationStatus::Authorized | PHAuthorizationStatus::Limited
                ));
            });
            // SAFETY: 系统文档里的类方法，答过的直接再答一次。
            unsafe {
                PHPhotoLibrary::requestAuthorizationForAccessLevel_handler(
                    PHAccessLevel::AddOnly,
                    &answered,
                );
            }
            answer
        };
        answer.await.unwrap_or(false)
    }

    pub async fn add(path: PathBuf, video: bool) -> Result<(), String> {
        let answer = {
            let (tell, answer) = oneshot::channel();
            let once = Once::new(tell);
            let change = RcBlock::new(move || request(&path, video));
            let done = RcBlock::new(move |kept: Bool, error: *mut NSError| {
                // SAFETY: 没成时系统给一个有效的错误，别的时候是空的。
                let why = unsafe { error.as_ref() }.map(|error| error.localizedDescription());
                once.tell(match why {
                    _ if kept.as_bool() => Ok(()),
                    Some(why) => Err(why.to_string()),
                    None => Err("系统没说为什么".into()),
                });
            });
            // SAFETY: 两个块都由系统留到用完；改动只在第一个块里提出，照文档的要求。
            unsafe {
                PHPhotoLibrary::sharedPhotoLibrary()
                    .performChanges_completionHandler(RcBlock::as_ptr(&change), Some(&done));
            }
            answer
        };
        answer.await.unwrap_or_else(|_| Err("系统没有回答".into()))
    }

    fn request(path: &Path, video: bool) {
        let kind = if video {
            PHAssetResourceType::Video
        } else {
            PHAssetResourceType::Photo
        };
        let from = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        // SAFETY: 只在改动的块里叫；文件由系统抄走，原来的还在。
        unsafe {
            PHAssetCreationRequest::creationRequestForAsset()
                .addResourceWithType_fileURL_options(kind, &from, None);
        }
    }
}
