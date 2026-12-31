//! App 里系统才做得到的几件事：把密钥放进系统的保管处、用相机扫码、往相册里存图、知道对方在不在电脑跟前和桌面上的事、看对方玩游戏、带着
//! 密钥收发文件、听局域网里有哪些服务端、问 Tailscale 里有哪些设备、收好正要送的附件、App 看不见以后接着提醒对方、画会动的她。界面和对话都在 TSX 里；哪个系统上都是同样的接口，做不到的如实说。

#[cfg(not(target_arch = "wasm32"))]
mod album;
#[cfg(target_os = "android")]
mod android;
mod away;
mod desk;
mod device;
#[cfg(not(target_arch = "wasm32"))]
mod disk;
mod ears;
mod figure;
#[cfg_attr(target_arch = "wasm32", path = "web/files.rs")]
mod files;
mod nearby;
#[cfg(not(target_arch = "wasm32"))]
mod net;
#[cfg_attr(target_arch = "wasm32", path = "web/outbox.rs")]
mod outbox;
#[cfg(any(target_os = "ios", test))]
mod pass;
mod presence;
#[cfg(any(target_os = "ios", target_os = "android", target_os = "linux", test))]
mod scanner;
mod senses;
mod sheets;
#[cfg(target_os = "linux")]
mod sound;
mod tailnet;
mod told;
#[cfg_attr(target_arch = "wasm32", path = "web/vault.rs")]
mod vault;

use std::sync::Arc;

use nsh_core::{element::assets, prelude::*};
use nsh_gpu::GpuRegistry;

#[native_module("lilith-native")]
fn native(registry: &mut Registry) {
    #[cfg(target_os = "ios")]
    away::install();
    #[cfg(not(target_arch = "wasm32"))]
    registry
        .fake("vault", Arc::new(vault::MemoryVault))
        .fake("disk", Arc::new(disk::Shelf));
    registry
        .assets(assets!())
        .module::<vault::Vault>()
        .module::<presence::Presence>()
        .fake("presence", Arc::new(presence::Pretend))
        .module::<desk::Desk>()
        .fake("desk", Arc::new(desk::Pretend))
        .module::<ears::Ears>()
        .fake("ears", Arc::new(ears::Pretend))
        .module::<senses::Senses>()
        .fake("senses", Arc::new(senses::Pretend))
        .module::<files::Files>()
        .module::<away::Away>()
        .module::<device::Device>()
        .module::<sheets::Sheets>()
        .module::<outbox::Outbox>()
        .module::<nearby::Nearby>()
        .fake("nearby", Arc::new(nearby::Pretend))
        .module::<tailnet::Tailnet>()
        .fake("tailnet", Arc::new(tailnet::Pretend))
        .gpu_renderer("lilith/figure", figure::FigureView::default)
        .gpu_renderer("lilith/desktop", figure::DesktopView::default);
}

#[native_components(ios)]
fn components(components: &nsh_platform_ios::Components) {
    scanner::register(components);
}

#[native_components(android)]
fn android_components(components: &nsh::Components) {
    scanner::register(components);
}

#[native_components(linux)]
fn linux_components(components: &nsh_platform_linux::Components) {
    scanner::register(components);
}
