//! 这台电脑在 Tailscale 里能连到的、对方自己的别的设备。组播过不了 Tailscale，听不到那边的广播，只能问这台电脑上的
//! Tailscale 有哪些设备，再挨个去看。没装、没登录时一台也没有；手机上的 App 问不到。

use std::{
    collections::HashMap,
    io::Read,
    net::{IpAddr, Ipv4Addr},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

use nsh_core::{JsonValue, fake::Fake, prelude::*};
use serde::Deserialize;
use tokio::sync::oneshot;

use crate::told::Told;

/// Tailscale 里的一台设备。
#[derive(JsObject, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
pub struct Machine {
    /// 在 Tailscale 里叫什么。
    pub name: String,
    /// Tailscale 分给它的 IPv4 地址。
    pub address: String,
}

/// Tailscale 里对方自己的设备。
#[module]
pub struct Tailnet;

#[module]
impl Tailnet {
    /// 现在在线的，按名字排，不算这一台。
    pub async fn machines() -> Vec<Machine> {
        if let Some(pretended) = FAKED.now() {
            return pretended;
        }
        if cfg!(any(target_os = "ios", target_os = "android")) {
            return Vec::new();
        }
        let (tell, told) = oneshot::channel();
        let asking = thread::Builder::new().name("tailnet".into());
        // 开不出线程时另一头断开，和没装一样
        let _ = asking.spawn(move || drop(tell.send(ask().and_then(|text| read(&text)))));
        told.await.ok().flatten().unwrap_or_default()
    }
}

/// 测试里由测试说有哪些设备，不去问真的。
static FAKED: Told<Option<Vec<Machine>>> = Told::new(None);

/// Tailscale 的服务卡住时不一直等。
const PATIENCE: Duration = Duration::from_secs(5);

fn ask() -> Option<Vec<u8>> {
    let mut child = Command::new("tailscale")
        .args(["status", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut said = child.stdout.take()?;
    let (tell, told) = mpsc::channel();
    thread::spawn(move || {
        let mut text = Vec::new();
        let whole = said.read_to_end(&mut text).is_ok();
        let _ = tell.send(whole.then_some(text));
    });
    let text = told.recv_timeout(PATIENCE).ok().flatten();
    if text.is_none() {
        let _ = child.kill();
    }
    child.wait().ok()?.success().then_some(text)?
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Status {
    #[serde(rename = "Self")]
    this: Node,
    peer: Option<HashMap<String, Node>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Node {
    #[serde(rename = "DNSName", default)]
    dns_name: String,
    #[serde(rename = "OS", default)]
    os: String,
    #[serde(rename = "UserID")]
    user: u64,
    #[serde(rename = "TailscaleIPs")]
    addresses: Option<Vec<IpAddr>>,
    tags: Option<Vec<String>>,
    #[serde(default)]
    online: bool,
}

impl Node {
    /// 打了标签的设备属于网络，不属于哪个人。
    fn owner(&self) -> Option<u64> {
        self.tags
            .as_ref()
            .is_none_or(Vec::is_empty)
            .then_some(self.user)
    }

    fn address(&self) -> Option<Ipv4Addr> {
        self.addresses.iter().flatten().find_map(|one| match one {
            IpAddr::V4(address) => Some(*address),
            IpAddr::V6(_) => None,
        })
    }
}

/// 同一个账号名下、在线的。iPhone 上开不了服务端，不去打扰。
fn read(text: &[u8]) -> Option<Vec<Machine>> {
    let Status { this, peer } = serde_json::from_slice(text)
        .inspect_err(|error| log::warn!("Tailscale 的回答读不懂：{error}"))
        .ok()?;
    let me = this.owner()?;
    let mut machines: Vec<_> = (peer.unwrap_or_default().values())
        .filter(|node| node.online && node.owner() == Some(me) && node.os != "iOS")
        .filter_map(|node| {
            Some(Machine {
                name: node.dns_name.split('.').next()?.to_owned(),
                address: node.address()?.to_string(),
            })
        })
        .collect();
    machines.sort();
    Some(machines)
}

/// 测试里用的：`set [[{ name, address }]]`。
pub struct Pretend;

impl Fake for Pretend {
    fn install(&self) {
        FAKED.tell(Some(Vec::new()));
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        if method != "set" {
            return Err("只能 set".into());
        }
        let machines = serde_json::from_value(args.first().cloned().unwrap_or_default())
            .map_err(|error| error.to_string())?;
        FAKED.tell(Some(machines));
        Ok(JsonValue::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(name: &str, last: u8, more: &str) -> String {
        format!(
            r#"{{"HostName":"localhost","DNSName":"{name}.example.ts.net.","OS":"linux","UserID":7,
            "TailscaleIPs":["fd7a:115c:a1e0::{last}","100.64.0.{last}"],"Online":true{more}}}"#
        )
    }

    fn found(this: &str, peers: &[String]) -> Option<Vec<Machine>> {
        let peers: Vec<_> = (peers.iter().enumerate())
            .map(|(index, peer)| format!(r#""nodekey:{index}":{peer}"#))
            .collect();
        read(format!(r#"{{"Self":{this},"Peer":{{{}}}}}"#, peers.join(",")).as_bytes())
    }

    #[test]
    fn only_my_own_machines_that_are_online() {
        let peers = [
            node("nas", 2, ""),
            node("desk", 3, r#","Tags":[]"#),
            node("off", 4, "").replace("true", "false"),
            node("friend", 5, "").replace(r#""UserID":7"#, r#""UserID":8"#),
            node("shared", 6, r#","Tags":["tag:server"]"#),
            node("phone", 7, "").replace("linux", "iOS"),
        ];
        let machine = |name: &str, address: &str| Machine {
            name: name.into(),
            address: address.into(),
        };
        assert_eq!(
            found(&node("me", 1, ""), &peers),
            Some(vec![
                machine("desk", "100.64.0.3"),
                machine("nas", "100.64.0.2")
            ])
        );
        // 这台电脑自己打了标签，就说不上谁是它的主人
        assert_eq!(found(&node("me", 1, r#","Tags":["tag:x"]"#), &peers), None);
    }

    #[test]
    fn logged_out_or_unreadable_is_nobody() {
        let logged_out = r#"{"Self":{"UserID":0,"TailscaleIPs":null},"Peer":null}"#;
        assert_eq!(read(logged_out.as_bytes()), Some(Vec::new()));
        assert_eq!(read(b"Logged out."), None);
    }
}
