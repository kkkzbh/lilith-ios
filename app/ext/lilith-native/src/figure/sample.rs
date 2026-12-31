//! 测试用的动作文件：一个只会左右挪的三角形。平时停在 0，各个动作停在自己的地方。

use serde_json::{Value, json};

use super::data::Figure;

/// 动作做多久（秒），之后几帧里挪回去，再接一遍平时的。
pub const ACT: f64 = 1.0;
/// 平时的动作有多少帧。
const IDLE: usize = 30;
/// 停在最后一帧的动作多记的几帧。
const HOLD: usize = 8;

/// 一种姿势：名字，和它的动作各停在哪里。
pub type Pose<'a> = (&'a str, &'a [(&'a str, i16)]);

/// `more` 是文件开头里的其他内容。
pub fn figure(more: Value, poses: &[Pose<'_>]) -> Figure {
    let file = file(more, poses);
    for length in [0, 3, 6, 40, file.len() - 1] {
        let cut =
            Figure::read(&file[..length]).and_then(|cut| cut.posture(poses[poses.len() - 1].0));
        assert!(cut.is_err(), "只有前 {length} 个字节也读得出来");
    }
    Figure::read(&file).unwrap()
}

/// 改过开头的文件。
pub fn altered(more: Value, poses: &[Pose<'_>], change: impl FnOnce(&mut Value)) -> Vec<u8> {
    let file = file(more, poses);
    let start = 8 + u32::from_le_bytes(file[4..8].try_into().unwrap()) as usize;
    let mut header = serde_json::from_slice(&file[8..start]).unwrap();
    change(&mut header);
    let header = header.to_string();
    let length = (header.len() as u32).to_le_bytes();
    [&file[..4], &length, header.as_bytes(), &file[start..]].concat()
}

fn file(mut header: Value, poses: &[Pose<'_>]) -> Vec<u8> {
    let mut blocks: Vec<u8> = Vec::new();
    let mut add = |content: &[u8]| {
        let packed = miniz_oxide::deflate::compress_to_vec_zlib(content, 6);
        let at = [blocks.len(), packed.len(), content.len()];
        blocks.extend(packed);
        at
    };
    let shape = [
        vec![0; 3 * 8],
        1f32.to_le_bytes().to_vec(),
        vec![0; 3 * 4],
        numbers(&[0, 1, 2]),
        numbers(&[1, 0, 1, 0, 1, 0]),
        numbers(&[0]),
    ];
    let shape = add(&shape.concat());
    let mut postures = serde_json::Map::new();
    let mut clip = |amounts: &[i16]| {
        let frames = amounts.len();
        let mut last = 0;
        let changes: Vec<i16> = amounts
            .iter()
            .map(|&now| now - std::mem::replace(&mut last, now))
            .collect();
        let content = [
            numbers(&[0]),
            numbers(&[0]),
            planes(&changes),
            planes(&vec![1; frames]),
            vec![255; frames * 4],
            planes(&vec![0; frames]),
        ];
        json!({ "frames": frames, "parts": 1, "slots": 1, "data": add(&content.concat()) })
    };
    let mut drawn = Vec::new();
    for (name, acts) in poses {
        let idle = clip(&[0; IDLE]);
        let acts: serde_json::Map<_, _> = acts
            .iter()
            .map(|&(act, to)| {
                let mut amounts = vec![to; (ACT * 30.0) as usize];
                // 走开前的停在最后一帧，其余的接着平时的
                if act.starts_with("leave:") {
                    amounts.extend([to; HOLD]);
                } else {
                    amounts.extend((0..IDLE as i16).map(|frame| to * (5 - frame).max(0) / 6));
                }
                (act.to_owned(), clip(&amounts))
            })
            .collect();
        drawn.push((*name, idle, acts));
    }
    for (name, idle, acts) in drawn {
        let mut posture = json!({
            "idle": idle, "acts": acts,
            "faces": { "smile": [[0, 0]], "sadness": [[0, 0]] },
            "talks": { "short": { "slot": 0, "parts": [0, 1] }, "long": { "slot": 0, "parts": [0, 0, 1] } },
            "blink": { "side": 2, "frames": 2, "ways": 0, "data": add(&[]) },
        });
        // 和真的皮肤一样，躺着时不跟着看
        if name != "lie" {
            // 看左是 -10、看右是 10；刚转过去时头发一点没动，过两帧才跟上
            let gaze = [numbers(&[0]), planes(&[-10, 10, -10, 10])].concat();
            let sway = [
                numbers(&[0]),
                planes(&[10, 5, 0, -10, -5, 0, 0, 0, 0, 0, 0, 0]),
            ]
            .concat();
            posture["gaze"] = json!({
                "side": 2, "frames": 1, "ways": 1, "data": add(&gaze),
                "from": [0, 0], "around": [-100, 100, -100, 100],
            });
            posture["sway"] = json!({ "frames": 3, "ways": 1, "data": add(&sway) });
        }
        postures.insert(name.to_owned(), posture);
    }
    let own = json!({
        "rate": 30, "blinkRate": 60, "ways": 1, "slots": 1, "orders": 1,
        "parts": [{ "slot": 0, "points": 3, "triangles": 1, "ways": 1 }],
        "names": { "body": 0 }, "shape": shape, "postures": postures,
        "picture": { "data": [0, 0, 0] },
    });
    let header = header.as_object_mut().expect("文件开头是一个对象");
    for (name, empty) in [
        ("loops", json!({})),
        ("trinkets", json!({})),
        ("bare", json!([])),
    ] {
        header.entry(name).or_insert(empty);
    }
    header.extend(own.as_object().unwrap().clone());
    let header = Value::Object(header.clone()).to_string();
    let mut file = b"FIG2".to_vec();
    file.extend((header.len() as u32).to_le_bytes());
    file.extend(header.as_bytes());
    file.extend(blocks);
    file
}

fn numbers(all: &[i16]) -> Vec<u8> {
    all.iter().flat_map(|number| number.to_le_bytes()).collect()
}

/// 低字节放前半，高字节放后半。
fn planes(all: &[i16]) -> Vec<u8> {
    let [low, high] = [0, 1].map(|byte| all.iter().map(move |number| number.to_le_bytes()[byte]));
    low.chain(high).collect()
}
