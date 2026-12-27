//! 录像：把正在玩的过程存下来，或者原样回放，不同版本的陪玩因此可以在同一段上比较。画面是 `.mp4`，声音是同名的 `.wav`。

use std::{
    error::Error,
    io::{Read, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::Arc,
};

use crate::{FRAMES_PER_SECOND, hearing::RATE, picture::Frame, senses::Moment};

/// 声音比画面落后这么多就补上静音（秒）：游戏没开声音的时候也要对得上时间。
const GAP: f64 = 0.5;

fn ffmpeg() -> Command {
    let mut command = Command::new("ffmpeg");
    command.args(["-v", "error", "-y"]);
    command
}

/// 从头到尾回放一段录像。
pub struct Replay {
    frames: Child,
    size: (usize, usize),
    sound: Vec<i16>,
    heard: usize,
    count: u32,
}

impl Replay {
    pub fn open(video: &Path) -> Result<Self, Box<dyn Error + Send + Sync>> {
        let asked = Command::new("ffprobe")
            .args(["-v", "error", "-select_streams", "v:0"])
            .args(["-show_entries", "stream=width,height", "-of", "csv=p=0"])
            .arg(video)
            .output()?;
        let answer = String::from_utf8(asked.stdout)?;
        let (width, height) = (answer.trim().split_once(','))
            .ok_or_else(|| format!("打不开录像 {}", video.display()))?;
        let frames = ffmpeg()
            .arg("-i")
            .arg(video)
            .args(["-f", "rawvideo", "-pix_fmt", "bgr0"])
            .args(["-r", &FRAMES_PER_SECOND.to_string(), "-"])
            .stdout(Stdio::piped())
            .spawn()?;
        let sound = video.with_extension("wav");
        let sound = if sound.exists() {
            let read = ffmpeg()
                .arg("-i")
                .arg(sound)
                .args(["-f", "s16le", "-ac", "1", "-ar", &RATE.to_string(), "-"])
                .output()?;
            samples(&read.stdout)
        } else {
            Vec::new()
        };
        Ok(Self {
            frames,
            size: (width.parse()?, height.parse()?),
            sound,
            heard: 0,
            count: 0,
        })
    }
}

impl Iterator for Replay {
    type Item = Moment;

    fn next(&mut self) -> Option<Moment> {
        let (width, height) = self.size;
        let mut pixels = vec![0; width * height * 4];
        self.frames.stdout.as_mut()?.read_exact(&mut pixels).ok()?;
        let now = f64::from(self.count) / f64::from(FRAMES_PER_SECOND);
        self.count += 1;
        let until = ((now * f64::from(RATE)) as usize).min(self.sound.len());
        let heard = self.sound[self.heard..until].to_vec();
        self.heard = until;
        Some(Moment {
            now,
            frame: Arc::new(Frame {
                width,
                height,
                pixels,
            }),
            heard,
            gain: Some(0.0),
        })
    }
}

/// 一字节一字节的小端 16 位采样。
pub fn samples(bytes: &[u8]) -> Vec<i16> {
    let (whole, _) = bytes.as_chunks();
    whole.iter().copied().map(i16::from_le_bytes).collect()
}

/// 正在写的录像。
pub struct Recorder {
    /// 第一帧来了才知道多大；窗口中途改了大小，录像沿用最初的，改了以后的不录。
    frames: Option<(Encoder, (usize, usize))>,
    sound: Encoder,
    video: std::path::PathBuf,
    count: u32,
    heard: usize,
}

/// 一个 ffmpeg，写完关上管道等它收尾。
struct Encoder {
    child: Child,
    input: Option<ChildStdin>,
}

impl Encoder {
    fn start(command: &mut Command) -> std::io::Result<Self> {
        let mut child = command.stdin(Stdio::piped()).spawn()?;
        Ok(Self {
            input: child.stdin.take(),
            child,
        })
    }

    fn write(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        self.input
            .as_mut()
            .map_or(Ok(()), |input| input.write_all(bytes))
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        self.input = None;
        let _ = self.child.wait();
    }
}

impl Recorder {
    pub fn start(video: &Path) -> std::io::Result<Self> {
        let sound = Encoder::start(
            ffmpeg()
                .args([
                    "-f",
                    "s16le",
                    "-ac",
                    "1",
                    "-ar",
                    &RATE.to_string(),
                    "-i",
                    "-",
                ])
                .arg(video.with_extension("wav")),
        )?;
        Ok(Self {
            frames: None,
            sound,
            video: video.to_owned(),
            count: 0,
            heard: 0,
        })
    }

    /// 写入一帧和新听到的声音；`ducked` 是声音被压低了多少分贝，存的是游戏原来的声音，回放时才不会把压低的一段当成配音
    /// 停了。
    pub fn add(&mut self, moment: &Moment, ducked: f64) -> std::io::Result<()> {
        let Moment {
            now, frame, heard, ..
        } = moment;
        let size = (frame.width, frame.height);
        let (encoder, first) = match &mut self.frames {
            Some(frames) => frames,
            none => none.insert((Self::video(&self.video, size)?, size)),
        };
        // 画面来得比预定慢时重复这一帧，录像的时间才和真实时间一致
        while size == *first && f64::from(self.count) <= now * f64::from(FRAMES_PER_SECOND) {
            encoder.write(&frame.pixels)?;
            self.count += 1;
        }
        let due = (now * f64::from(RATE)) as usize;
        let missing = due.saturating_sub(self.heard + heard.len());
        if missing as f64 > GAP * f64::from(RATE) {
            self.sound.write(&vec![0; missing * 2])?;
            self.heard += missing;
        }
        let louder = 10_f64.powf(ducked / 20.0);
        let bytes = (heard.iter())
            .flat_map(|&sample| ((f64::from(sample) * louder) as i16).to_le_bytes())
            .collect::<Vec<_>>();
        self.heard += heard.len();
        self.sound.write(&bytes)
    }

    /// 中途崩溃时已写的部分仍能播放。
    fn video(path: &Path, (width, height): (usize, usize)) -> std::io::Result<Encoder> {
        Encoder::start(
            ffmpeg()
                .args(["-f", "rawvideo", "-pix_fmt", "bgr0"])
                .args(["-s", &format!("{width}x{height}")])
                .args(["-r", &FRAMES_PER_SECOND.to_string(), "-i", "-"])
                .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "24"])
                .args(["-threads", "2", "-g", &(FRAMES_PER_SECOND * 10).to_string()])
                .args([
                    "-pix_fmt",
                    "yuv420p",
                    "-movflags",
                    "+frag_keyframe+empty_moov",
                ])
                .arg(path),
        )
    }
}
