//! iPhone 上由系统听（`dns_sd`）：App 自己收组播要向 Apple 另外申请。
//!
//! 听到一个名字以后，再问它开在哪台电脑、哪个端口，然后问那台电脑的地址，三步都由系统答。只在主线程上做，系统的回答也
//! 回到主线程。

use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    ffi::{CStr, CString, c_char, c_int, c_void},
    net::Ipv4Addr,
    ptr, slice,
};

use dispatch2::DispatchQueue;

use super::{DENIED, Said, tell};

const SERVICE: &CStr = c"_lilith._tcp";
/// 来了一个，没有这一位是走了一个（`kDNSServiceFlagsAdd`）。
const ADD: u32 = 0x2;
const IPV4: u32 = 0x1;
/// 对方不让 App 用本地网络（`kDNSServiceErr_PolicyDenied`）。
const DENIED_BY_USER: i32 = -65570;

type Service = *mut c_void;
type OnBrowse =
    extern "C" fn(Service, u32, u32, i32, *const c_char, *const c_char, *const c_char, *mut c_void);
type OnResolve = extern "C" fn(
    Service,
    u32,
    u32,
    i32,
    *const c_char,
    *const c_char,
    u16,
    u16,
    *const u8,
    *mut c_void,
);
type OnAddress =
    extern "C" fn(Service, u32, u32, i32, *const c_char, *const Address, u32, *mut c_void);

/// `sockaddr_in`：长度、种类、端口、地址。
#[repr(C)]
struct Address {
    length: u8,
    family: u8,
    port: u16,
    ip: [u8; 4],
}

// SAFETY: 都是系统库里的函数，参数照 `dns_sd.h` 写。
unsafe extern "C" {
    fn DNSServiceBrowse(
        service: *mut Service,
        flags: u32,
        interface: u32,
        kind: *const c_char,
        domain: *const c_char,
        told: OnBrowse,
        context: *mut c_void,
    ) -> i32;
    fn DNSServiceResolve(
        service: *mut Service,
        flags: u32,
        interface: u32,
        name: *const c_char,
        kind: *const c_char,
        domain: *const c_char,
        told: OnResolve,
        context: *mut c_void,
    ) -> i32;
    fn DNSServiceGetAddrInfo(
        service: *mut Service,
        flags: u32,
        interface: u32,
        protocol: u32,
        host: *const c_char,
        told: OnAddress,
        context: *mut c_void,
    ) -> i32;
    fn DNSServiceSetDispatchQueue(service: Service, queue: *const DispatchQueue) -> i32;
    fn DNSServiceRefDeallocate(service: Service);
    fn TXTRecordGetValuePtr(
        length: u16,
        record: *const c_void,
        key: *const c_char,
        size: *mut u8,
    ) -> *const c_void;
}

/// 向系统问着的一件事，扔掉就不问了。
struct Asking(Service);

impl Asking {
    /// `begin` 开始问，回答从主线程来。
    fn new(begin: impl FnOnce(*mut Service) -> i32) -> Result<Self, i32> {
        let mut service = ptr::null_mut();
        match begin(&mut service) {
            0 => {
                let asking = Self(service);
                // SAFETY: 刚问的，还没扔掉；主队列一直都在。
                match unsafe { DNSServiceSetDispatchQueue(service, DispatchQueue::main()) } {
                    0 => Ok(asking),
                    error => Err(error),
                }
            }
            error => Err(error),
        }
    }
}

impl Drop for Asking {
    fn drop(&mut self) {
        // SAFETY: 只扔这一次；扔了以后系统不再回答。
        unsafe { DNSServiceRefDeallocate(self.0) }
    }
}

/// 从哪块网卡上听到的、叫什么。
type Key = (u32, String);

/// 听到的一个，问到哪算哪。
#[derive(Default)]
struct Heard {
    /// 正在问开在哪台电脑、那台电脑的地址，变了系统会再说。
    asking: Vec<Asking>,
    id: Option<String>,
    host: Option<String>,
    target: String,
    port: u16,
    addresses: HashSet<Ipv4Addr>,
}

#[derive(Default)]
struct Ear {
    browsing: Option<Asking>,
    heard: HashMap<u64, (Key, Heard)>,
    /// 听到过多少个，当编号：系统回答时带着它。
    count: u64,
}

thread_local! {
    static EAR: RefCell<Ear> = RefCell::default();
}

pub fn listen(on: bool) {
    DispatchQueue::main().exec_async(move || {
        if on {
            start();
        } else {
            drop(EAR.take());
            tell([]);
        }
    });
}

fn start() {
    if EAR.with_borrow(|ear| ear.browsing.is_some()) {
        return;
    }
    // SAFETY: 字符串一直都在，不带别的。
    let asked = Asking::new(|service| unsafe {
        DNSServiceBrowse(
            service,
            0,
            0,
            SERVICE.as_ptr(),
            ptr::null(),
            browsed,
            ptr::null_mut(),
        )
    });
    match asked {
        Ok(asking) => EAR.with_borrow_mut(|ear| ear.browsing = Some(asking)),
        Err(error) => failed(error),
    }
}

/// 对方后来又允许了的，下次开始听时就知道。
fn failed(error: i32) {
    if error == DENIED_BY_USER {
        DENIED.tell(true);
    } else {
        log::warn!("听不了局域网里的广播：{error}");
    }
    // 正在系统的回答里，等它说完再扔
    DispatchQueue::main().exec_async(|| drop(EAR.take()));
}

/// SAFETY: `text` 是系统给的字符串。
unsafe fn text(text: *const c_char) -> String {
    unsafe { CStr::from_ptr(text) }
        .to_string_lossy()
        .into_owned()
}

extern "C" fn browsed(
    _: Service,
    flags: u32,
    interface: u32,
    error: i32,
    name: *const c_char,
    kind: *const c_char,
    domain: *const c_char,
    _: *mut c_void,
) {
    if error != 0 {
        return failed(error);
    }
    DENIED.tell(false);
    // SAFETY: 没有出错时三个都有。
    let key = (interface, unsafe { text(name) });
    EAR.with_borrow_mut(|ear| ear.heard.retain(|_, (one, _)| *one != key));
    if flags & ADD == 0 {
        return report();
    }
    let number = EAR.with_borrow_mut(|ear| {
        ear.count += 1;
        ear.count
    });
    // SAFETY: 三个字符串在这次回答里都在，系统自己抄走。
    let asked = Asking::new(|service| unsafe {
        DNSServiceResolve(
            service,
            0,
            interface,
            name,
            kind,
            domain,
            resolved,
            number as *mut c_void,
        )
    });
    match asked {
        Ok(asking) => EAR.with_borrow_mut(|ear| {
            let one = Heard {
                asking: vec![asking],
                ..Heard::default()
            };
            ear.heard.insert(number, (key, one));
        }),
        Err(error) => log::warn!("问不到它在哪：{error}"),
    }
}

extern "C" fn resolved(
    _: Service,
    _: u32,
    interface: u32,
    error: i32,
    _: *const c_char,
    target: *const c_char,
    port: u16,
    length: u16,
    record: *const u8,
    number: *mut c_void,
) {
    if error != 0 {
        return log::warn!("问不到它在哪：{error}");
    }
    // SAFETY: 没有出错时都有。
    let host = unsafe { text(target) };
    let written = |key: &CStr| {
        let mut size = 0;
        // SAFETY: 记录有 `length` 那么长，得到的指在它里面。
        unsafe {
            let value = TXTRecordGetValuePtr(length, record.cast(), key.as_ptr(), &mut size);
            (!value.is_null()).then(|| {
                let value = slice::from_raw_parts(value.cast::<u8>(), size.into());
                String::from_utf8_lossy(value).into_owned()
            })
        }
    };
    let (id, name) = (written(c"id"), written(c"host"));
    let Ok(asked_host) = CString::new(host.as_str()) else {
        return;
    };
    // SAFETY: 主机名系统自己抄走。
    let asked = Asking::new(|service| unsafe {
        DNSServiceGetAddrInfo(
            service,
            0,
            interface,
            IPV4,
            asked_host.as_ptr(),
            addressed,
            number,
        )
    });
    EAR.with_borrow_mut(|ear| {
        let Some((_, one)) = ear.heard.get_mut(&(number as u64)) else {
            return;
        };
        (one.id, one.host, one.target) = (id, name, host);
        one.port = u16::from_be(port);
        one.addresses.clear();
        // 上一次问地址的不要了
        one.asking.truncate(1);
        match asked {
            Ok(asking) => one.asking.push(asking),
            Err(error) => log::warn!("问不到它的地址：{error}"),
        }
    });
    report();
}

extern "C" fn addressed(
    _: Service,
    flags: u32,
    _: u32,
    error: i32,
    _: *const c_char,
    address: *const Address,
    _: u32,
    number: *mut c_void,
) {
    if error != 0 {
        return log::warn!("问不到它的地址：{error}");
    }
    // SAFETY: 没有出错时有，只问了 IPv4，就是这个形状；开头两个字节怎样都读得。
    let Some(address) = (unsafe { address.as_ref() }) else {
        return;
    };
    if c_int::from(address.family) != 2 {
        return;
    }
    let ip = Ipv4Addr::from(address.ip);
    EAR.with_borrow_mut(|ear| {
        if let Some((_, one)) = ear.heard.get_mut(&(number as u64)) {
            if flags & ADD == 0 {
                one.addresses.remove(&ip);
            } else {
                one.addresses.insert(ip);
            }
        }
    });
    report();
}

fn report() {
    let found: Vec<_> = EAR.with_borrow(|ear| {
        (ear.heard.values())
            .filter_map(|((_, name), one)| {
                Said {
                    name,
                    id: one.id.as_deref(),
                    host: one.host.as_deref(),
                    target: &one.target,
                    port: one.port,
                }
                .found(one.addresses.iter().copied())
            })
            .collect()
    });
    tell(found);
}
