//! 网页上不存密钥：页面就是从 Bot 那里来的，本机入口能打开就是主人，设备入口的密钥在脚本读不到的 Cookie 里。

use nsh_core::prelude::*;

#[module]
pub struct Vault;

#[module]
impl Vault {
    pub async fn read(name: String) -> Result<Option<String>, String> {
        Ok((name == "account").then(|| r#"{"base":"","key":""}"#.into()))
    }

    pub async fn write(_name: String, _value: String) -> Result<(), String> {
        Ok(())
    }

    pub async fn remove(_name: String) -> Result<(), String> {
        Ok(())
    }
}
