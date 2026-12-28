//! 从用着的程序、在放的播放器和麦克风看出对方在做什么。程序是哪一类，看它的启动项写的分类（freedesktop 的主分类和附加分类）。

use nsh_core::prelude::*;
use serde::Deserialize;

/// 她认得的几类程序。
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, PropEnum)]
#[serde(rename_all = "lowercase")]
pub enum Activity {
    Coding,
    Video,
    Browsing,
    Design,
    Chat,
}

/// 对方在做什么。
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, JsObject)]
#[serde(default)]
pub struct Doing {
    /// 用着的程序是哪一类；认不出时为 `null`。
    pub activity: Option<Activity>,
    /// 有播放器在放音乐。
    pub music: bool,
    /// 正在看视频：用着的播放器或者浏览器正在放东西。
    pub watching: bool,
    /// 有程序在用麦克风，多半是在开会或者打电话。
    pub meeting: bool,
}

impl Doing {
    pub const NOTHING: Self = Self {
        activity: None,
        music: false,
        watching: false,
        meeting: false,
    };

    /// `app` 是用着的程序的分类，`players` 是在放的各个播放器的分类，`sounding` 是正在出声的各个程序的。
    ///
    /// 有的播放器不告诉桌面自己在放（mpv 就是），看它出没出声；浏览器出声的可能是别的标签页，不这样看。
    pub fn read(
        app: &[String],
        players: &[Vec<String>],
        sounding: &[Vec<String>],
        meeting: bool,
    ) -> Self {
        let activity = Activity::of(app);
        let same = |one: &Vec<String>| Activity::of(one) == activity;
        let watching = match activity {
            Some(Activity::Video) => players.iter().chain(sounding).any(same),
            Some(Activity::Browsing) => players.iter().any(same),
            _ => false,
        };
        Self {
            activity,
            music: players.iter().any(|one| plays_music(one)),
            watching,
            meeting,
        }
    }
}

impl Activity {
    /// 写在前面的先算。
    const KINDS: [(Self, &[&str]); 5] = [
        (Self::Chat, &["InstantMessaging", "Chat", "IRCClient"]),
        (Self::Browsing, &["WebBrowser"]),
        (
            Self::Coding,
            &["IDE", "Development", "TerminalEmulator", "TextEditor"],
        ),
        // 只写 `Graphics` 的多半是看图的
        (
            Self::Design,
            &[
                "2DGraphics",
                "3DGraphics",
                "RasterGraphics",
                "VectorGraphics",
            ],
        ),
        (Self::Video, &["Video"]),
    ];

    fn of(categories: &[String]) -> Option<Self> {
        (Self::KINDS.iter())
            .find(|(_, names)| has(categories, names))
            .map(|(kind, _)| *kind)
    }
}

/// 能放视频的和浏览器分不清在放什么，不算。
fn plays_music(categories: &[String]) -> bool {
    has(categories, &["Audio", "Music", "AudioVideo"]) && !has(categories, &["Video", "WebBrowser"])
}

fn has(categories: &[String], names: &[&str]) -> bool {
    (categories.iter()).any(|one| names.contains(&one.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(text: &str) -> Vec<String> {
        text.split(';').map(String::from).collect()
    }

    #[test]
    fn a_program_is_known_by_what_its_launcher_says() {
        for (categories, expected) in [
            ("Qt;KDE;System;TerminalEmulator", Some(Activity::Coding)),
            ("Network;WebBrowser", Some(Activity::Browsing)),
            ("Network;InstantMessaging;Qt", Some(Activity::Chat)),
            ("AudioVideo;Player;Video", Some(Activity::Video)),
            ("Graphics;2DGraphics;RasterGraphics", Some(Activity::Design)),
            ("Graphics;Viewer", None),
            ("Game", None),
        ] {
            assert_eq!(
                Doing::read(&kinds(categories), &[], &[], false).activity,
                expected,
                "{categories}"
            );
        }
    }

    #[test]
    fn only_a_player_that_cannot_show_video_is_taken_for_music() {
        for (player, music) in [
            ("AudioVideo;Audio;Player", true),
            ("AudioVideo;Audio;Video;Player", false),
            ("Network;WebBrowser", false),
        ] {
            assert_eq!(
                Doing::read(&[], &[kinds(player)], &[], false).music,
                music,
                "{player}"
            );
        }
    }

    #[test]
    fn watching_takes_the_program_in_use_to_be_the_one_playing() {
        let (browser, mpv) = (kinds("Network;WebBrowser"), kinds("AudioVideo;Video"));
        let watching = |app: &Vec<String>, players: &[Vec<String>]| {
            Doing::read(app, players, &[], false).watching
        };
        assert!(watching(&browser, std::slice::from_ref(&browser)));
        assert!(watching(&mpv, &[browser.clone(), mpv.clone()]));
        assert!(!watching(&browser, std::slice::from_ref(&mpv)));
        assert!(!watching(
            &kinds("Development"),
            std::slice::from_ref(&browser)
        ));
        // 不说自己在放的播放器，出声就是在放；浏览器不算
        let heard =
            |app: &Vec<String>| Doing::read(app, &[], std::slice::from_ref(app), false).watching;
        assert!(heard(&mpv));
        assert!(!heard(&browser));
    }
}
