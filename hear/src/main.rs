//! 在苹果的系统上真的听一次：把 App 里的 `ios.rs` 原样编进来，听到什么就打出来。
#![allow(clippy::all)]
mod ios;
use std::{net::Ipv4Addr, sync::Mutex, time::Instant};

#[derive(Debug, PartialEq, Clone)]
pub struct Found { name: String, host: String, id: Option<String>, target: String, addresses: Vec<String> }
pub struct Said<'a> { pub name: &'a str, pub id: Option<&'a str>, pub host: Option<&'a str>, pub target: &'a str, pub port: u16 }
impl Said<'_> {
    pub fn found(self, addresses: impl IntoIterator<Item = Ipv4Addr>) -> Option<Found> {
        let addresses: Vec<_> = addresses.into_iter().map(|one| format!("http://{one}:{}", self.port)).collect();
        (!addresses.is_empty()).then(|| Found { name: self.name.into(), host: self.host.unwrap_or("?").into(), id: self.id.map(Into::into), target: self.target.into(), addresses })
    }
}
static START: Mutex<Option<Instant>> = Mutex::new(None);
fn say(text: String) { println!("{:5.1}s {text}", START.lock().unwrap().unwrap().elapsed().as_secs_f32()); }
pub fn tell(heard: impl IntoIterator<Item = Found>) { say(format!("听到 {:?}", heard.into_iter().collect::<Vec<_>>())); }
pub struct Denied;
impl Denied { pub fn tell(&self, now: bool) { say(format!("不让听 {now}")); } }
pub static DENIED: Denied = Denied;
struct Out;
impl log::Log for Out { fn enabled(&self, _: &log::Metadata) -> bool { true } fn log(&self, one: &log::Record) { say(format!("{}", one.args())); } fn flush(&self) {} }

fn main() {
    let main_queue = dispatch2::DispatchQueue::main();
    let _ = main_queue;
    *START.lock().unwrap() = Some(Instant::now());
    log::set_logger(&Out).unwrap(); log::set_max_level(log::LevelFilter::Warn);
    ios::listen(true);
    std::thread::spawn(|| { std::thread::sleep(std::time::Duration::from_secs(16)); ios::listen(false); std::thread::sleep(std::time::Duration::from_secs(1)); std::process::exit(0) });
    // 和 App 一样由主线程的 run loop 送来；dispatch_main 会换到别的线程上
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" { fn CFRunLoopRun(); }
    unsafe { CFRunLoopRun() }
    say("run loop 停了".into());
}
