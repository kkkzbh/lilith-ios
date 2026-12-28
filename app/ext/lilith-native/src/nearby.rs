//! 同一个局域网里开着的 Lilith 服务端：它们打开“网络访问”以后在局域网里广播自己（服务端的 `devices/beacon.ts`），这里听着。
//!
//! 广播谁都能发，听到的只当作“也许在这里”，连上去以后照样要确认身份、要对方批准。

#[cfg(target_os = "ios")]
mod ios;
#[cfg(not(any(target_os = "ios", target_arch = "wasm32")))]
mod multicast;

use std::net::Ipv4Addr;

use nsh_core::{JsonValue, fake::Fake, prelude::*};
use serde::Deserialize;

use crate::told::Told;

/// 听到的一个服务端。
#[derive(JsObject, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
pub struct Found {
    /// 她叫什么。
    pub name: String,
    /// 开在哪台电脑上。
    pub host: String,
    /// 这个服务端的编号，换了地址也不变。
    pub id: String,
    /// 从哪里连，例如 `http://192.168.1.5:5145`；电脑有几块网卡时有几个。
    pub addresses: Vec<String>,
}

/// 局域网里的 Lilith 服务端。
#[module]
pub struct Nearby;

#[module]
impl Nearby {
    /// 现在听得到的，按名字排，同一个只有一条；听着的时候跟着变。
    pub fn found(_cx: &mut ModuleCx) -> Signal<Vec<Found>> {
        FOUND.follow()
    }

    /// 对方不让 App 用本地网络：听不到，局域网里的地址也连不上。只有 iPhone 会问。
    pub fn denied(_cx: &mut ModuleCx) -> Signal<bool> {
        DENIED.follow()
    }

    /// 开始听，或者停下；停下时听到的都忘掉。iPhone 第一次听的时候系统会问对方。浏览器收不到广播，一直听不到。
    pub fn listen(on: bool) {
        if FAKED.now() {
            return;
        }
        #[cfg(target_os = "ios")]
        ios::listen(on);
        #[cfg(not(any(target_os = "ios", target_arch = "wasm32")))]
        multicast::listen(on);
        #[cfg(target_arch = "wasm32")]
        let _ = on;
    }
}

static FOUND: Told<Vec<Found>> = Told::new(Vec::new());
static DENIED: Told<bool> = Told::new(false);
/// 测试里由测试说听到了谁，不真的去听。
static FAKED: Told<bool> = Told::new(false);

/// 广播里说的一个服务端：TXT 记录里写着的两项、网络上的主机名、在哪里。没写编号的不是我们的。
struct Said<'a> {
    name: &'a str,
    id: Option<&'a str>,
    host: Option<&'a str>,
    target: &'a str,
    port: u16,
}

impl Said<'_> {
    fn found(self, addresses: impl IntoIterator<Item = Ipv4Addr>) -> Option<Found> {
        let mut addresses: Vec<_> = (addresses.into_iter())
            .filter(|address| !address.is_loopback() && !address.is_unspecified())
            .collect();
        addresses.sort();
        addresses.dedup();
        let id = self.id.filter(|id| !id.is_empty())?;
        let target = self.target.trim_end_matches('.').trim_end_matches(".local");
        (!addresses.is_empty()).then(|| Found {
            name: self.name.to_owned(),
            host: (self.host.filter(|host| !host.is_empty()).unwrap_or(target)).to_owned(),
            id: id.to_owned(),
            addresses: (addresses.iter())
                .map(|address| format!("http://{address}:{}", self.port))
                .collect(),
        })
    }
}

/// 现在听到的是这些。同一个服务端从几块网卡上听到时合成一条。
fn tell(heard: impl IntoIterator<Item = Found>) {
    let mut found: Vec<Found> = Vec::new();
    for one in heard {
        match found.iter_mut().find(|other| other.id == one.id) {
            Some(same) => {
                same.addresses.extend(one.addresses);
                same.addresses.sort();
                same.addresses.dedup();
            }
            None => found.push(one),
        }
    }
    found.sort();
    FOUND.tell(found);
}

/// 测试里用的：`set [[{ name, host, id, addresses }]]`、`deny [true | false]`。
pub struct Pretend;

impl Fake for Pretend {
    fn install(&self) {
        FAKED.tell(true);
        FOUND.tell(Vec::new());
        DENIED.tell(false);
    }

    fn call(&self, method: &str, args: &[JsonValue]) -> Result<JsonValue, String> {
        let first = args.first().cloned().unwrap_or(JsonValue::Null);
        match method {
            "set" => tell(
                serde_json::from_value::<Vec<Found>>(first).map_err(|error| error.to_string())?,
            ),
            "deny" => DENIED.tell(first.as_bool().ok_or("要写 true 或 false")?),
            _ => return Err("只能 set 或 deny".into()),
        }
        Ok(JsonValue::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(id: Option<&'static str>, host: Option<&'static str>) -> Said<'static> {
        Said {
            name: "Lilith",
            id,
            host,
            target: "desk.local.",
            port: 5145,
        }
    }

    #[test]
    fn a_server_is_read_from_what_it_broadcasts() {
        let [lan, loopback] = [Ipv4Addr::new(192, 168, 1, 5), Ipv4Addr::LOCALHOST];
        let found = said(Some("a"), Some("书房"))
            .found([lan, loopback, lan])
            .unwrap();
        assert_eq!(found.host, "书房");
        assert_eq!(found.addresses, ["http://192.168.1.5:5145"]);
        assert_eq!(said(Some("a"), None).found([lan]).unwrap().host, "desk");
        // 没有编号的、只有本机地址的不要
        assert_eq!(said(None, None).found([lan]), None);
        assert_eq!(said(Some("a"), None).found([loopback]), None);
    }

    #[test]
    fn one_server_heard_twice_is_one_entry() {
        let at = |last| said(Some("a"), None).found([Ipv4Addr::new(10, 0, 0, last)]);
        tell([at(9), at(2), at(9)].into_iter().flatten());
        let now = FOUND.now();
        assert_eq!(now.len(), 1);
        assert_eq!(
            now[0].addresses,
            ["http://10.0.0.2:5145", "http://10.0.0.9:5145"]
        );
    }
}
