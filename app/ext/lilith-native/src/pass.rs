//! 通行证：用设备密钥签的，放在请求里证明自己是哪台设备，密钥本身不在线路上出现。算法见约定（`contract.ts`）里的
//! `AppVouched`，和界面里的 `client.ts` 是同一套；看得见时由界面给，这里是给 App 看不见以后自己发的请求。

use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

/// 用这么久（毫秒）就换一张，和界面里的一样。
const PASS_MS: u64 = 30 * 60_000;

/// `now` 是现在（Unix 毫秒）。
pub fn pass(key: &str, now: u64) -> String {
    let at = now / PASS_MS * PASS_MS;
    let secret = hex(&Sha256::digest(key));
    let mut sign = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("多长的密钥都行");
    sign.update(format!("pass {at}").as_bytes());
    format!("pass.{at}.{}", hex(&sign.finalize().into_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 期望的是 Node 照 `client.ts` 的写法算出来的。
    #[test]
    fn the_same_as_the_interface_makes() {
        let made =
            "pass.1798700400000.ee27a47eeb49a5e8191fca80284ee9f4e6185602860983d661470ec5fc9cd1ef";
        assert_eq!(pass("k-1", 1_798_700_400_000), made);
        assert_eq!(pass("k-1", 1_798_700_400_000 + PASS_MS - 1), made);
        assert_ne!(pass("k-1", 1_798_700_400_000 + PASS_MS), made);
    }
}
