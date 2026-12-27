//! 她说话时压低游戏的声音：对着一套临时开的、没有任何设备的 PipeWire 试，没装 PipeWire 的机器上跳过。

#![cfg(target_os = "linux")]

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

use serde_json::Value;

/// 压低 12 分贝以后是原来的多少。
const LOW: f64 = 0.251;

/// 只有一个放了没人听见的输出，真的设备一个也不碰。
const CONFIG: [(&str, &str); 2] = [
    (
        "pipewire/pipewire.conf.d/sink.conf",
        "context.objects = [ { factory = adapter args = { factory.name = support.null-audio-sink \
         node.name = quiet media.class = Audio/Sink audio.position = [ FL FR ] object.linger = true } } ]",
    ),
    (
        "wireplumber/wireplumber.conf.d/devices.conf",
        "wireplumber.profiles = { main = { monitor.alsa = disabled monitor.alsa-midi = disabled \
         monitor.bluez = disabled monitor.bluez-midi = disabled monitor.v4l2 = disabled \
         monitor.libcamera = disabled support.reserve-device = disabled } }",
    ),
];

/// 一套临时的声音系统，和里面放着声音的程序。
struct Sound {
    home: PathBuf,
    running: Vec<Child>,
}

impl Sound {
    fn open(name: &str) -> Option<Self> {
        let home = std::env::temp_dir().join(format!("lilith-{name}-{}", std::process::id()));
        fs::create_dir_all(&home).unwrap();
        // 一秒的安静，放的时候一遍遍重来
        let mut wav = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x02\0\x80\xbb\0\0\0\xee\x02\0\x04\0\x10\0data\0\0\0\0".to_vec();
        let data = 48_000 * 4 * 60_u32;
        wav[4..8].copy_from_slice(&(data + 36).to_le_bytes());
        wav[40..44].copy_from_slice(&data.to_le_bytes());
        wav.resize(44 + data as usize, 0);
        fs::write(home.join("quiet.wav"), wav).unwrap();
        for (file, text) in CONFIG {
            let file = home.join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        let mut sound = Self {
            home,
            running: Vec::new(),
        };
        let daemon = sound.command("pipewire").spawn().ok()?;
        sound.running.push(daemon);
        until(|| sound.home.join("pipewire-0").exists());
        for program in ["wireplumber", "pipewire-pulse"] {
            let running = sound.command(program).spawn().ok()?;
            sound.running.push(running);
        }
        until(|| sound.home.join("pulse/native").exists());
        Some(sound)
    }

    fn command(&self, program: &str) -> Command {
        let mut command = Command::new(program);
        command
            .env("XDG_RUNTIME_DIR", &self.home)
            .env("XDG_CONFIG_HOME", &self.home)
            .env("XDG_STATE_HOME", &self.home)
            .env("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent")
            .env_remove("PIPEWIRE_REMOTE")
            .env_remove("PULSE_SERVER")
            .env_remove("PULSE_RUNTIME_PATH")
            .env_remove("PIPEWIRE_RUNTIME_DIR")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        command
    }

    /// 开一个放着声音的程序，返回它的进程号。`pw-play` 直接连 PipeWire，`paplay` 经 PulseAudio 的接口，多数游戏是后一种。
    fn play(&mut self, program: &str) -> u32 {
        let playing = self
            .command(program)
            .arg(self.home.join("quiet.wav"))
            .spawn()
            .unwrap();
        let pid = playing.id();
        self.running.push(playing);
        until(|| self.volumes(pid).is_some());
        pid
    }

    /// `pid` 放的声音：滑块，和实际的响度。
    fn volumes(&self, pid: u32) -> Option<(f64, f64)> {
        let (_, props) = self.stream(pid)?;
        let loud = |key: &str| props[key][0].as_f64();
        Some((loud("channelVolumes")?, loud("softVolumes")?))
    }

    /// 它的编号和各项设置。
    fn stream(&self, pid: u32) -> Option<(u64, Value)> {
        let asked = pid.to_string();
        let told = (self.command("pw-dump").stdout(Stdio::piped()))
            .output()
            .ok()?;
        let all: Vec<Value> = serde_json::from_slice(&told.stdout).ok()?;
        let client = (all.iter())
            .find(|one| {
                let props = &one["info"]["props"];
                props["pipewire.sec.pid"] == pid && props["media.class"].is_null()
            })
            .map(|client| &client["id"]);
        let stream = all.iter().find(|one| {
            let props = &one["info"]["props"];
            props["media.class"] == "Stream/Output/Audio"
                && (Some(&props["client.id"]) == client
                    || props["application.process.id"]
                        .to_string()
                        .trim_matches('"')
                        == asked)
        })?;
        let props = stream["info"]["params"]["Props"].get(0)?;
        Some((stream["id"].as_u64()?, props.clone()))
    }

    /// 对方把滑块拖到这里。
    fn slide(&self, pid: u32, to: f64) {
        let (id, _) = self.stream(pid).unwrap();
        let set = format!("{{ channelVolumes: [ {to}, {to} ] }}");
        let done = self
            .command("pw-cli")
            .args(["set-param", &id.to_string(), "Props", &set])
            .status();
        assert!(done.unwrap().success());
        until(|| self.volumes(pid).unwrap().0 == to);
    }

    /// 压低 `pid` 的声音的程序。
    fn ducker(&self, pid: u32) -> Child {
        let program = Path::new(env!("CARGO_BIN_EXE_lilith-senses"));
        self.command(program.to_str().unwrap())
            .args(["duck", &pid.to_string()])
            .stdin(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap()
    }
}

impl Drop for Sound {
    fn drop(&mut self) {
        for child in self.running.iter_mut().rev() {
            let _ = child.kill();
            let _ = child.wait();
        }
        let _ = fs::remove_dir_all(&self.home);
    }
}

fn until(done: impl Fn() -> bool) {
    let began = Instant::now();
    while !done() {
        assert!(began.elapsed() < Duration::from_secs(10), "等了太久");
        sleep(Duration::from_millis(20));
    }
}

fn say(ducker: &mut Child, order: &str) {
    writeln!(ducker.stdin.as_mut().unwrap(), "{order}").unwrap();
}

fn near(one: f64, other: f64) -> bool {
    (one - other).abs() < 0.002
}

/// 压低着的时候让它这样结束，返回它怎么退出的。
fn ended(name: &str, end: impl Fn(&mut Child)) -> Option<ExitStatus> {
    let mut sound = Sound::open(name)?;
    let (game, other) = (sound.play("paplay"), sound.play("pw-play"));
    sound.slide(game, 0.5);
    let mut ducker = sound.ducker(game);
    say(&mut ducker, "down");
    until(|| near(sound.volumes(game).unwrap().1, 0.5 * LOW));
    // 滑块不动，别的声音不动
    assert_eq!(sound.volumes(game).unwrap().0, 0.5);
    assert_eq!(sound.volumes(other).unwrap(), (1.0, 1.0));
    end(&mut ducker);
    let status = ducker.wait().unwrap();
    // 写滑块的值就是放回来：这时实际的响度跟着滑块，不再看写过的低的那个
    assert_eq!(sound.volumes(game).unwrap().0, 0.5);
    assert!(sound.volumes(game).unwrap().1 > 0.5 * LOW);
    Some(status)
}

#[test]
fn the_game_gets_its_volume_back_when_the_senses_are_gone() {
    let gone = ended("gone", |ducker| drop(ducker.stdin.take()));
    assert!(gone.is_none_or(|status| status.success()));
}

#[test]
fn the_game_gets_its_volume_back_when_told_to_stop() {
    let told = ended("told", |ducker| {
        let done = Command::new("kill").arg(ducker.id().to_string()).status();
        assert!(done.unwrap().success());
    });
    assert!(told.is_none_or(|status| status.success()));
}

#[test]
fn a_volume_the_person_picks_meanwhile_stays() {
    let Some(mut sound) = Sound::open("picked") else {
        return;
    };
    let game = sound.play("pw-play");
    let mut ducker = sound.ducker(game);
    say(&mut ducker, "down");
    until(|| near(sound.volumes(game).unwrap().1, LOW));
    sound.slide(game, 0.3);
    say(&mut ducker, "up");
    drop(ducker.stdin.take());
    assert!(ducker.wait().unwrap().success());
    assert_eq!(sound.volumes(game).unwrap().0, 0.3);
}
