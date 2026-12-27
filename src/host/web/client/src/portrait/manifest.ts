/**
 * 会动的头像怎么画、什么时候做什么。清单由装皮肤的脚本写进皮肤目录，素材和站在桌面上的她是同一份。
 */

/** 脸上的表情和身上的动作，写的都是骨骼动画的名字，都可以没有。 */
export interface Look {
    readonly face?: string;
    readonly act?: string;
}

/** 一直保持的样子：刚变成这样时做一次动作，之后每隔 `every` 秒（取两者之间）再做一次。 */
export interface Mood extends Look {
    readonly every?: readonly [number, number];
}

/** 皮肤自带的一句话。`hours` 是只在几点到几点说，写成 `HH:MM`，可以跨过半夜。 */
export interface Line extends Look {
    readonly text?: string;
    /** 配音文件。 */
    readonly voice?: string;
    readonly hours?: readonly [string, string];
}

/** 她的样子跟着什么变：闲着、有事在做、在等对方回应、连接断了。 */
export type MoodName = 'idle' | 'busy' | 'asking' | 'offline';

/**
 * 她开口的场合，每一种都由一件刚发生的事引出。
 *
 * - `touch`、`rub`：被点了一下、被摸头；
 * - `greet`：对方好一阵没来，又来了；
 * - `listen`：安静了一阵，对方开始打字；
 * - `thinking`：对方的话还没回，想得有点久；
 * - `take`：接下一件事，派出了任务或定了时；
 * - `asking`：有事等对方回应；
 * - `agreed`、`declined`：对方回应了，或者没答应；
 * - `stopped`：任务被停下了；
 * - `done`、`failed`：任务做成了、没做成；
 * - `due`：对方让它到点提醒的事到点了；
 * - `fresh`：清除了上下文，重新开始；
 * - `reconnected`：断开一阵之后又连上了。
 */
export type Occasion =
    | 'touch'
    | 'rub'
    | 'greet'
    | 'listen'
    | 'thinking'
    | 'take'
    | 'asking'
    | 'agreed'
    | 'declined'
    | 'stopped'
    | 'done'
    | 'failed'
    | 'due'
    | 'fresh'
    | 'reconnected';

/** 清单。位置和长短用骨骼坐标，原点在脚下。 */
export interface PortraitManifest {
    /** 播放组件（spine-webgl 的 ES 模块）、骨骼和图集。 */
    readonly runtime: string;
    readonly skeleton: string;
    readonly atlas: string;
    /** 叠在一起穿的几套部件。 */
    readonly wear: readonly string[];
    /** 圆框的圆心和半径 `[横, 竖, 半径]`。 */
    readonly disc: readonly [number, number, number];
    /** 圆框里的底色，从中间到边上。 */
    readonly backdrop: readonly string[];
    /** 能伸到圆框外面的部件，其余的只画在圆里。 */
    readonly outside: readonly string[];
    /** 平时的动作和说话的口型。 */
    readonly idle: string;
    readonly talk: string;
    /** 眨眼的动画，和从开头起眼皮在动的时长（秒）：素材在后面留了一长段不动的。 */
    readonly blink: { readonly face: string; readonly seconds: number };
    /** 带着头和眼睛转的骨骼，和左右、上下最多挪多远。 */
    readonly gaze: { readonly bone: string; readonly reach: readonly [number, number] };
    readonly moods: Readonly<Record<MoodName, Mood>>;
    /** 每个场合的样子，台词自己写了的以台词为准。 */
    readonly looks: Readonly<Partial<Record<Occasion, Look>>>;
    /** 每个场合能说的话；皮肤没有的场合只换样子，不说话。 */
    readonly lines: Readonly<Partial<Record<Occasion, readonly Line[]>>>;
}
