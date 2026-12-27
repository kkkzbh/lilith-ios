//! 对方在玩什么：从够大的窗口里认出游戏，向 KWin 要它的画面，一直看到它关掉，再找下一个。

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

use gio::glib::{self, KeyFile, KeyFileFlags};
use tokio::sync::watch::Receiver;

use super::{SEEN, screen::Screen};
use crate::desk::{
    GAME, Game,
    games::{Installed, Process, steam_field},
};

/// 窗口开了这么久还在才认：启动画面一闪就过。
const SETTLED: Duration = Duration::from_secs(2);

/// 够大的窗口：在 KWin 里的编号，和它的进程。
pub type Big = Vec<(String, u32)>;

/// 一直找，直到被取消。
pub async fn follow(mut windows: Receiver<Big>) {
    // KWin 不给画面的窗口，不再去要
    let mut refused = HashSet::new();
    loop {
        let (window, pid, name) = find(&mut windows, &refused).await;
        if let Err(error) = watch(&window, pid, name).await {
            log::info!("看不了游戏的画面：{error}");
            refused.insert(window);
        }
        GAME.tell(None);
    }
}

/// 等到有游戏为止；开着不止一个时取正用着的那个。
async fn find(windows: &mut Receiver<Big>, refused: &HashSet<String>) -> (String, u32, String) {
    loop {
        let before = windows.borrow_and_update().clone();
        glib::timeout_future(SETTLED).await;
        let still: Big = (windows.borrow().iter())
            .filter(|one| before.contains(one) && !refused.contains(&one.0))
            .cloned()
            .collect();
        let games = gio::spawn_blocking(move || games(still)).await;
        let mut games = games.unwrap_or_default();
        if !games.is_empty() {
            let used = (SEEN.lock().ok()).and_then(|seen| seen.window.clone());
            let used = games
                .iter()
                .position(|(window, ..)| Some(window) == used.as_ref());
            return games.swap_remove(used.unwrap_or(games.len() - 1));
        }
        if windows.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// 看到窗口关掉为止。
async fn watch(window: &str, pid: u32, name: String) -> Result<(), String> {
    let mut screen = Screen::of(window)?;
    let node = screen.shown().await?;
    log::info!("在玩《{name}》");
    GAME.tell(Some(Game {
        name,
        pid,
        screen: node,
    }));
    screen.closed().await
}

/// 其中的游戏。
fn games(windows: Big) -> Vec<(String, u32, String)> {
    if windows.is_empty() {
        return Vec::new();
    }
    let installed = installed();
    let named = windows.into_iter().filter_map(|(window, pid)| {
        let name = inspect(pid)?.game(&installed, steam_name)?;
        Some((window, pid, name))
    });
    named.collect()
}

/// 一个进程的来历；已经结束或者不让看时为 `None`。
fn inspect(pid: u32) -> Option<Process> {
    let root = PathBuf::from(format!("/proc/{pid}"));
    let mut places = vec![
        fs::read_link(root.join("cwd")).ok()?,
        fs::read_link(root.join("exe")).ok()?,
    ];
    let command = fs::read(root.join("cmdline")).ok()?;
    let command = String::from_utf8_lossy(command.split(|&byte| byte == 0).next()?);
    // Wine 程序的命令行写的是 Windows 的路径，Z: 盘就是根目录
    if let Some(path) = command.strip_prefix("Z:").or(command.strip_prefix("z:")) {
        places.push(path.replace('\\', "/").into());
    }
    let environment = fs::read(root.join("environ")).ok()?;
    let steam = (environment.split(|&byte| byte == 0))
        .find_map(|entry| entry.strip_prefix(b"SteamAppId="))
        .map(|id| String::from_utf8_lossy(id).into_owned());
    Some(Process {
        places,
        steam: steam.filter(|id| !id.is_empty() && id != "0"),
    })
}

/// 启动菜单里归在“游戏”类、写明了目录的；有中文名就用中文名，对话和记忆都是中文。写成主目录或者根目录的，认不出是哪个游戏。
fn installed() -> Vec<Installed> {
    let home = glib::home_dir();
    let read = |path: &Path| {
        let file = KeyFile::new();
        let flags = KeyFileFlags::KEEP_TRANSLATIONS;
        file.load_from_file(path, flags).ok()?;
        let entry = |key: &str| file.string("Desktop Entry", key).ok();
        let folder = PathBuf::from(entry("Path")?.as_str());
        let game = entry("Categories")?.split(';').any(|one| one == "Game");
        let name = entry("Name[zh_CN]").or_else(|| entry("Name"))?;
        (game && folder.is_absolute() && folder != Path::new("/") && folder != home).then(|| {
            Installed {
                name: name.into(),
                folder,
            }
        })
    };
    let shared = glib::system_data_dirs();
    (std::iter::once(glib::user_data_dir()).chain(shared))
        .filter_map(|data| fs::read_dir(data.join("applications")).ok())
        .flat_map(|files| files.flatten().map(|file| file.path()))
        .filter(|path| path.extension().is_some_and(|kind| kind == "desktop"))
        .filter_map(|path| read(&path))
        .collect()
}

/// 装着的 Steam 游戏的名字。
fn steam_name(id: &str) -> Option<String> {
    let main = glib::user_data_dir().join("Steam/steamapps");
    let listed = fs::read_to_string(main.join("libraryfolders.vdf")).unwrap_or_default();
    let others = steam_field(&listed, "path").map(|path| Path::new(path).join("steamapps"));
    std::iter::once(main.clone())
        .chain(others)
        .find_map(|library| {
            let manifest =
                fs::read_to_string(library.join(format!("appmanifest_{id}.acf"))).ok()?;
            steam_field(&manifest, "name").next().map(String::from)
        })
}
