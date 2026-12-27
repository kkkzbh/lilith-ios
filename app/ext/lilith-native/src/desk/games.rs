//! 从系统里已有的信息认出一个程序是哪个游戏，不需要逐个登记：启动菜单里归在“游戏”类的启动项写着游戏的目录，Steam 给它
//! 启动的游戏带上编号。

#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

use std::path::PathBuf;

use nsh_core::prelude::*;
use serde::Deserialize;

/// 对方正在玩的一个游戏。
#[derive(Clone, Debug, Default, Deserialize, PartialEq, JsObject)]
pub struct Game {
    pub name: String,
    /// 它的进程，声音凭这个找。
    pub pid: u32,
    /// 它的画面在 PipeWire 里的编号。
    pub screen: u32,
}

/// 启动菜单里的一个游戏。
#[derive(Clone, Debug, PartialEq)]
pub struct Installed {
    pub name: String,
    pub folder: PathBuf,
}

/// 一个程序的来历。
#[derive(Clone, Debug, Default)]
pub struct Process {
    /// 它在哪些目录和文件里运行。
    pub places: Vec<PathBuf>,
    /// Steam 给它的编号。
    pub steam: Option<String>,
}

impl Process {
    /// 是哪个游戏；不是游戏时为 `None`。目录套着目录的，算最里面那个；`steam` 是按编号查 Steam 里的名字。
    pub fn game(
        &self,
        installed: &[Installed],
        steam: impl FnOnce(&str) -> Option<String>,
    ) -> Option<String> {
        let inside = |one: &&Installed| self.places.iter().any(|at| at.starts_with(&one.folder));
        let owner =
            (installed.iter().filter(inside)).max_by_key(|one| one.folder.components().count());
        owner
            .map(|one| one.name.clone())
            .or_else(|| self.steam.as_deref().and_then(steam))
    }
}

/// Steam 的登记文件里写的一项，例如 `"name"  "Hollow Knight"`。
pub fn steam_field<'a>(text: &'a str, key: &str) -> impl Iterator<Item = &'a str> {
    let key = format!("\"{key}\"");
    text.lines().filter_map(move |line| {
        let value = line.trim().strip_prefix(&key)?.trim();
        value.strip_prefix('"')?.strip_suffix('"')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn installed(name: &str, folder: &str) -> Installed {
        Installed {
            name: name.into(),
            folder: folder.into(),
        }
    }

    fn running(places: &[&str]) -> Process {
        Process {
            places: places.iter().map(PathBuf::from).collect(),
            steam: None,
        }
    }

    #[test]
    fn a_program_inside_a_games_folder_is_that_game() {
        let games = [
            installed("启动器", "/games"),
            installed("人狼村之谜", "/games/Raging Loop"),
        ];
        let named = |places: &[&str]| running(places).game(&games[1..], |_| None);
        let wine = ["/usr/bin/wine", "/games/Raging Loop/bin/ragingloop.exe"];
        assert_eq!(named(&wine).as_deref(), Some("人狼村之谜"));
        assert_eq!(named(&["/games/Raging Loop 2/game"]), None);
        assert_eq!(named(&["/home/me"]), None);
        let innermost = running(&["/games/Raging Loop"]).game(&games, |_| None);
        assert_eq!(innermost.as_deref(), Some("人狼村之谜"));
    }

    #[test]
    fn a_steam_game_takes_its_name_from_the_library() {
        let mut process = running(&["/steam/common/Hollow Knight"]);
        process.steam = Some("367520".into());
        let manifest =
            "\"AppState\"\n{\n\t\"appid\"\t\t\"367520\"\n\t\"name\"\t\t\"Hollow Knight\"\n}";
        let name = process.game(&[installed("人狼村之谜", "/games/Raging Loop")], |id| {
            assert_eq!(id, "367520");
            steam_field(manifest, "name").next().map(String::from)
        });
        assert_eq!(name.as_deref(), Some("Hollow Knight"));
    }
}
