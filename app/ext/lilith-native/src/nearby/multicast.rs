//! 自己听组播（mDNS），电脑和安卓上用。和系统里别的程序共用一个端口，各听各的。

use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Mutex, MutexGuard, PoisonError},
    thread,
};

use mdns_sd::{ResolvedService, ServiceDaemon, ServiceEvent, instance_name_unescaped};

use super::{Found, Said, tell};

const SERVICE: &str = "_lilith._tcp.local.";

/// 正听着的那一次，和它是第几次。
struct Listening {
    daemon: Option<ServiceDaemon>,
    turn: u32,
}

static LISTENING: Mutex<Listening> = Mutex::new(Listening {
    daemon: None,
    turn: 0,
});

fn listening() -> MutexGuard<'static, Listening> {
    LISTENING.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn listen(on: bool) {
    let mut now = listening();
    if on == now.daemon.is_some() {
        return;
    }
    now.turn += 1;
    #[cfg(target_os = "android")]
    lock::hold(on);
    if let Some(daemon) = now.daemon.take() {
        // 说一声就行，不用等它停好
        let _ = daemon.shutdown();
        return tell([]);
    }
    match start(now.turn) {
        Ok(daemon) => now.daemon = Some(daemon),
        Err(error) => log::warn!("听不了局域网里的广播：{error}"),
    }
}

fn start(turn: u32) -> mdns_sd::Result<ServiceDaemon> {
    let daemon = ServiceDaemon::new()?;
    let events = daemon.browse(SERVICE)?;
    thread::spawn(move || {
        let mut heard: HashMap<String, Found> = HashMap::new();
        // 停下以后这一头也就断了
        while let Ok(event) = events.recv() {
            match event {
                ServiceEvent::ServiceResolved(service) => {
                    match read(&service) {
                        Some(found) => heard.insert(service.fullname.clone(), found),
                        None => heard.remove(&service.fullname),
                    };
                }
                ServiceEvent::ServiceRemoved(_, name) => {
                    heard.remove(&name);
                }
                ServiceEvent::SearchStopped(_) => break,
                _ => continue,
            }
            // 已经停下、或者又重新开始了的，不再算数
            let now = listening();
            if now.turn != turn {
                break;
            }
            tell(heard.values().cloned());
        }
    });
    Ok(daemon)
}

fn read(service: &ResolvedService) -> Option<Found> {
    let addresses = (service.addresses.iter()).filter_map(|address| match address.to_ip_addr() {
        IpAddr::V4(address) => Some(address),
        IpAddr::V6(_) => None,
    });
    let written = |key| service.txt_properties.get_property_val_str(key);
    Said {
        name: &instance_name_unescaped(&service.fullname),
        id: written("id"),
        host: written("host"),
        target: &service.host,
        port: service.port,
    }
    .found(addresses)
}

/// 安卓平时不收组播，要拿着这个锁才收；它费电，不听了就放开。
#[cfg(target_os = "android")]
mod lock {
    use std::sync::Mutex;

    use nsh::{
        jni::{
            JNIEnv,
            errors::Result as Java,
            objects::{GlobalRef, JObject, JValue},
        },
        with_env,
    };

    static HELD: Mutex<Option<GlobalRef>> = Mutex::new(None);

    pub fn hold(on: bool) {
        let mut held = HELD.lock().unwrap_or_else(|broken| broken.into_inner());
        let done = with_env(|env| match held.take() {
            Some(lock) if !on => env.call_method(lock, "release", "()V", &[]).map(|_| None),
            None if on => take(env).map(Some),
            same => Ok(same),
        });
        match done {
            Ok(now) => *held = now,
            Err(error) => log::warn!("安卓不让收组播：{error}"),
        }
    }

    fn take(env: &mut JNIEnv<'_>) -> Java<GlobalRef> {
        // SAFETY: nsh 在 App 自己的代码跑起来之前就设好了，一直不删。
        let app = unsafe { JObject::from_raw(ndk_context::android_context().context().cast()) };
        let name = env.new_string("wifi")?;
        let wifi = env
            .call_method(
                &app,
                "getSystemService",
                "(Ljava/lang/String;)Ljava/lang/Object;",
                &[JValue::Object(&name)],
            )?
            .l()?;
        let tag = env.new_string("lilith-nearby")?;
        let lock = env
            .call_method(
                &wifi,
                "createMulticastLock",
                "(Ljava/lang/String;)Landroid/net/wifi/WifiManager$MulticastLock;",
                &[JValue::Object(&tag)],
            )?
            .l()?;
        env.call_method(&lock, "acquire", "()V", &[])?;
        env.new_global_ref(lock)
    }
}
