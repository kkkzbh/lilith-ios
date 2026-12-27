//! 台词记录：把逐帧认出的文字变成“什么时候出现了哪句话”。同一套规则用于所有游戏，不区分画面里哪里是对话框：
//!
//! - 一行字按位置跟踪。打字机效果下同一位置的字会越来越长，等它不再变化才记下；
//! - 一直留在画面上的字（背景涂鸦、按钮、血量）只在出现时记一次；
//! - 只看到一次就消失的字，把握够高才记，快速点过去的台词因此不会丢。

/// 把握比这还低的，多半是背景花纹被当成了字。
const SCORE: f32 = 0.75;
/// 只出现过一次的字要有这么高的把握才记。
const SCORE_ONCE: f32 = 0.9;
/// 一行字消失多久后，同一位置再出现同样的字算作新的一句（秒）。
const FORGET: f64 = 2.0;
/// 两次认出的字相似到这个程度算同一句，容忍个别字认不稳。
const SAME: f32 = 0.8;
/// 占的位置也完全一样时放宽到这个程度：几个字的短语错一个字，相似度就会掉到 0.8 以下。
const SAME_IN_PLACE: f32 = 0.5;
/// 比这还短的多半是界面上的数字和按钮，一直在变也不算正在出台词。
const SHORTEST: usize = 4;
/// 一行字这么久没再变长，就算显示完了（秒）。
const TYPED: f64 = 1.2;

/// 占画面宽高的比例。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Place {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

impl Place {
    fn height(&self) -> f32 {
        self.bottom - self.top
    }

    fn around(self, other: Self) -> Self {
        Self {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }
}

/// 一次认出的一行字。
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub text: String,
    /// 把握，0 到 1。
    pub score: f32,
    pub place: Place,
}

/// 画面上出现的一段话，多行合在一起。
#[derive(Clone, Debug, PartialEq)]
pub struct Told {
    /// 第一次出现的时间（秒）。
    pub at: f64,
    pub text: String,
    pub top: f32,
}

struct Track {
    line: Line,
    since: f64,
    seen_at: f64,
    /// 上次出现新字的时间。
    grown_at: f64,
    seen: u32,
    /// 已经记下的文字。
    told: Option<String>,
    /// 记下之后又变长了，等它停下来再记一次。
    growing: bool,
}

impl Track {
    fn new(line: Line, now: f64) -> Self {
        Self {
            line,
            since: now,
            seen_at: now,
            grown_at: now,
            seen: 1,
            told: None,
            growing: false,
        }
    }

    fn missed(&self) -> bool {
        self.told.is_none() && self.line.score >= SCORE_ONCE
    }

    fn tell(&mut self) -> (f64, Line) {
        self.told = Some(self.line.text.clone());
        self.growing = false;
        (self.since, self.line.clone())
    }
}

/// 逐帧接收认出的文字，给出新出现的话。
#[derive(Default)]
pub struct Tracker {
    tracks: Vec<Track>,
}

impl Tracker {
    /// 收下一帧里的全部文字行，返回到这一帧为止刚显示完整的话，从上到下。
    pub fn update(&mut self, now: f64, lines: Vec<Line>) -> Vec<Told> {
        let read = |line: &Line| line.score >= SCORE && !line.text.trim().is_empty();
        let mut rows = whole_rows(lines.into_iter().filter(read).collect());
        let mut told = Vec::new();
        self.tracks.retain_mut(|track| {
            let Some(found) = rows.iter().position(|row| starts_at(&track.line, row)) else {
                if track.missed() {
                    told.push(track.tell());
                }
                return now - track.seen_at < FORGET;
            };
            let row = rows.remove(found);
            if grew(&track.line, &row) {
                track.line = row;
                (track.seen, track.growing, track.grown_at) = (1, true, now);
            } else if reread(&track.line, &row) {
                track.seen += 1;
                if row.score > track.line.score {
                    track.line = row;
                }
            } else {
                // 同一位置换了一句；上一句没来得及稳定就被点掉的，把握够高时补记
                if track.missed() {
                    told.push(track.tell());
                }
                *track = Track::new(row, now);
            }
            track.seen_at = now;
            if track.seen >= 2 && (track.told.is_none() || track.growing) {
                track.growing = false;
                if track.told.as_ref() != Some(&track.line.text) {
                    told.push(track.tell());
                }
            }
            true
        });
        let new = rows.into_iter().map(|row| Track::new(row, now));
        self.tracks.extend(new);
        joined(told)
    }

    /// 这一刻是不是正有一句话在往外显示。
    pub fn typing(&self, now: f64) -> bool {
        self.tracks.iter().any(|track| {
            (track.told.is_none() || track.growing)
                && track.line.text.chars().count() >= SHORTEST
                && now - track.grown_at < TYPED
        })
    }

    /// 结束了，把还没稳定、但把握够高的话补记下来。
    pub fn finish(&mut self) -> Vec<Told> {
        let left = std::mem::take(&mut self.tracks);
        joined(
            left.into_iter()
                .filter(Track::missed)
                .map(|mut track| track.tell())
                .collect(),
        )
    }
}

/// 两段文字有多像：最长的公共子序列占多少，0 到 1。
fn likeness(first: &str, second: &str) -> f32 {
    let (first, second): (Vec<_>, Vec<_>) = (first.chars().collect(), second.chars().collect());
    if first.is_empty() && second.is_empty() {
        return 1.0;
    }
    let mut row = vec![0_u32; second.len() + 1];
    for one in &first {
        let mut before = 0;
        for (index, other) in second.iter().enumerate() {
            let above = row[index + 1];
            row[index + 1] = if one == other {
                before + 1
            } else {
                above.max(row[index])
            };
            before = above;
        }
    }
    2.0 * row[second.len()] as f32 / (first.len() + second.len()) as f32
}

/// `after` 是同一行字又认了一次，差别只来自认不稳。
fn reread(before: &Line, after: &Line) -> bool {
    let alike = likeness(&before.text, &after.text);
    let slack = before.place.height().max(after.place.height()) * 0.3;
    let in_place = (before.place.left - after.place.left).abs() < slack
        && (before.place.right - after.place.right).abs() < slack;
    alike >= if in_place { SAME_IN_PLACE } else { SAME }
}

/// `after` 是 `before` 继续往下显示的结果：字变多了，右边也跟着往外移。
fn grew(before: &Line, after: &Line) -> bool {
    let length = before.text.chars().count();
    let shown: String = after.text.chars().take(length).collect();
    after.text.chars().count() > length
        && after.place.right - before.place.right >= before.place.height() * 0.3
        && likeness(&before.text, &shown) >= SAME
}

/// 左边和上边对齐：一行字变长时右边会动，左上角不动。
fn starts_at(first: &Line, second: &Line) -> bool {
    let slack = first.place.height().max(second.place.height()) * 0.6;
    (first.place.top - second.place.top).abs() < slack
        && (first.place.left - second.place.left).abs() < slack
}

/// 把同一行里被拆开的几截接回去：高低和字号一致，间隔不超过一个多字宽。
fn whole_rows(mut lines: Vec<Line>) -> Vec<Line> {
    lines.sort_by(|a, b| a.place.left.total_cmp(&b.place.left));
    let mut rows: Vec<Line> = Vec::new();
    for line in lines {
        let continues = |row: &&mut Line| {
            let (tall, low) = (row.place.height(), line.place.height());
            let height = tall.max(low);
            // 横向的比例按 16:9 换算成和高度相同的单位
            let gap = (line.place.left - row.place.right) * 16.0 / 9.0;
            (row.place.top - line.place.top).abs() < height * 0.3
                && tall.min(low) > height * 0.7
                && (-height * 0.5..height * 1.5).contains(&gap)
        };
        match rows.iter_mut().find(continues) {
            Some(row) => {
                row.text += &line.text;
                row.score = row.score.min(line.score);
                row.place = Place {
                    right: line.place.right,
                    ..row.place.around(line.place)
                };
            }
            None => rows.push(line),
        }
    }
    rows
}

/// 把同时记下的相邻行合成一段：左边对齐、字号相近、行距正常。
fn joined(mut told: Vec<(f64, Line)>) -> Vec<Told> {
    told.sort_by(|(_, a), (_, b)| {
        (a.place.top.total_cmp(&b.place.top)).then(a.place.left.total_cmp(&b.place.left))
    });
    let mut blocks: Vec<(Told, Place)> = Vec::new();
    for (at, line) in told {
        let follows = |(_, last): &&mut (Told, Place)| {
            let (upper, lower) = (last.height(), line.place.height());
            let height = upper.max(lower);
            (last.left - line.place.left).abs() < height
                && upper.min(lower) > height * 0.7
                && (-height * 0.3..height).contains(&(line.place.top - last.bottom))
        };
        match blocks.iter_mut().find(follows) {
            Some((block, last)) => {
                block.at = block.at.min(at);
                block.text = format!("{}\n{}", block.text, line.text);
                *last = line.place;
            }
            None => blocks.push((
                Told {
                    at,
                    text: line.text,
                    top: line.place.top,
                },
                line.place,
            )),
        }
    }
    blocks.into_iter().map(|(block, _)| block).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 一行字；宽度按字数算，和真的一样随文字变长。
    fn line(text: &str) -> Line {
        let width = text.chars().count() as f32 * 0.015;
        Line {
            text: text.into(),
            score: 0.99,
            place: Place {
                left: 0.2,
                top: 0.8,
                right: 0.2 + width,
                bottom: 0.83,
            },
        }
    }

    /// 每半秒一帧，返回按顺序记下的话。
    fn record(frames: &[Vec<Line>]) -> Vec<String> {
        let mut tracker = Tracker::default();
        let mut told = Vec::new();
        for (index, lines) in frames.iter().enumerate() {
            told.extend(tracker.update(index as f64 * 0.5, lines.clone()));
        }
        told.extend(tracker.finish());
        told.into_iter().map(|one| one.text).collect()
    }

    #[test]
    fn a_line_being_typed_is_recorded_once_when_complete() {
        let frames = ["这里", "这里是囚", "这里是囚牢。", "这里是囚牢。"];
        assert_eq!(
            record(&frames.map(|text| vec![line(text)])),
            ["这里是囚牢。"]
        );
    }

    #[test]
    fn a_line_clicked_away_quickly_is_kept() {
        let frames = ["住手吧。", "不要再欺负人了！", "不要再欺负人了！"];
        assert_eq!(
            record(&frames.map(|text| vec![line(text)])),
            ["住手吧。", "不要再欺负人了！"]
        );
    }

    #[test]
    fn text_in_the_background_is_recorded_once_however_it_is_read() {
        let frames = ["tuck", "tuok", "tuck", "tuok"].map(|text| vec![line(text)]);
        assert_eq!(record(&frames), ["tuck"]);
    }

    #[test]
    fn the_lines_of_one_message_are_joined() {
        let mut second = line("她的心愈发沉重。");
        (second.place.top, second.place.bottom) = (0.84, 0.87);
        let message = vec![line("霸凌日益变本加厉，"), second];
        assert_eq!(
            record(&[message.clone(), message]),
            ["霸凌日益变本加厉，\n她的心愈发沉重。"]
        );
    }

    #[test]
    fn a_row_read_in_pieces_is_put_back() {
        let first = line("大概是因为做了噩梦，");
        let mut second = line("她的呼吸相当紊乱，");
        let width = second.place.right - second.place.left;
        second.place.left = first.place.right + 0.002;
        second.place.right = second.place.left + width;
        let row = vec![first, second];
        assert_eq!(
            record(&[row.clone(), row]),
            ["大概是因为做了噩梦，她的呼吸相当紊乱，"]
        );
    }

    #[test]
    fn what_is_read_without_confidence_is_ignored() {
        let unsure = Line {
            score: 0.6,
            ..line("スWN")
        };
        assert!(record(&[vec![unsure.clone()], vec![unsure]]).is_empty());
    }

    #[test]
    fn a_line_is_typing_until_it_stops_growing() {
        let mut tracker = Tracker::default();
        let frames = [
            "这里是",
            "这里是囚牢",
            "这里是囚牢，出不去",
            "这里是囚牢，出不去",
        ];
        let typing = frames.iter().enumerate().map(|(index, text)| {
            let now = index as f64 * 0.5;
            tracker.update(now, vec![line(text)]);
            tracker.typing(now)
        });
        assert_eq!(typing.collect::<Vec<_>>(), [false, true, true, false]);
    }

    #[test]
    fn a_changing_number_is_not_a_line_being_typed() {
        let mut tracker = Tracker::default();
        for (index, text) in ["99", "87", "61"].iter().enumerate() {
            let now = index as f64 * 0.5;
            tracker.update(now, vec![line(text)]);
            assert!(!tracker.typing(now));
        }
    }
}
