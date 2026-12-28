/** 接管窗口：画面和输入怎么写，指针的动作怎么变成输入。服务端和客户端用同一份。 */

/** 一个可以接管的标签页。 */
export interface TakeoverPage {
    readonly id: string;
    readonly title: string;
    readonly url: string;
}

/** 推过来的一帧画面。 */
export interface TakeoverFrame {
    /** JPEG 的 base64。 */
    readonly data: string;
    /** 页面的 CSS 像素宽高，用来换算点击位置。 */
    readonly width: number;
    readonly height: number;
}

/** 一次输入，坐标是页面 CSS 像素。 */
export type TakeoverInput =
    | {
          readonly type: 'mouse';
          readonly action: 'down' | 'up' | 'move';
          readonly x: number;
          readonly y: number;
          /** 移动时左键是否按着（拖动）。 */
          readonly pressed?: boolean;
      }
    | {
          readonly type: 'wheel';
          readonly x: number;
          readonly y: number;
          readonly dx: number;
          readonly dy: number;
      }
    | { readonly type: 'key'; readonly key: string }
    | { readonly type: 'text'; readonly text: string };

/** 页面上的一个位置，CSS 像素。 */
export interface Point {
    readonly x: number;
    readonly y: number;
}

/** 手指放下后等这么久才算按下：这期间来了第二根手指就是要滚动，不能先在那里点一下。 */
const PRESS_AFTER_MS = 120;
/** 拖动时最多每隔多少毫秒记一次移动。 */
const MOVE_INTERVAL_MS = 30;
/** 一批最多这么多个，和服务端的上限一致。 */
const BATCH = 200;

/**
 * 接管窗口里的手：把指针在画面上的动作变成给 Bot 浏览器的输入，按发生的先后送过去。
 *
 * 一批还在路上时，后来的攒着，等它送到再一起送：各送各的会乱了先后，线路慢时松手赶在最后几步的前面，
 * 滑块就停在半路。
 *
 * 鼠标或一根手指是点和拖，两根手指是滚动。
 */
export class TakeoverHand {
    private waiting: TakeoverInput[] = [];
    private sending = false;
    /** 放在画面上的指针和它们现在的位置。 */
    private readonly pointers = new Map<number, Point>();
    /** 刚放下、还不算按下的那根手指走过的地方。 */
    private path: Point[] | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;
    /** 按着的是哪个指针。 */
    private pressing: number | null = null;
    private scrolling = false;
    private lastMove = 0;

    /** @param deliver - 送一批输入；送不到由它自己说，不抛出。 */
    constructor(private readonly deliver: (batch: TakeoverInput[]) => Promise<void>) {}

    /** 排上一个输入，前面的都送到了才轮到它。 */
    send(input: TakeoverInput): void {
        const last = this.waiting.at(-1);
        if (input.type === 'wheel' && last?.type === 'wheel') {
            this.waiting[this.waiting.length - 1] = {
                ...input,
                dx: last.dx + input.dx,
                dy: last.dy + input.dy,
            };
        } else this.waiting.push(input);
        if (!this.sending) void this.flush();
    }

    /** 指针放下。 */
    down(id: number, at: Point, touch: boolean): void {
        this.pointers.set(id, at);
        if (this.pointers.size === 1) {
            this.path = [at];
            if (touch) this.timer = setTimeout(() => this.press(id), PRESS_AFTER_MS);
            else this.press(id);
        } else if (this.path) {
            this.forget();
            this.scrolling = true;
        }
    }

    /** 放下的指针移动了。 */
    move(id: number, at: Point): void {
        const from = this.pointers.get(id);
        if (!from) return;
        this.pointers.set(id, at);
        if (this.path) this.path.push(at);
        else if (this.pressing === id) {
            if (Date.now() - this.lastMove >= MOVE_INTERVAL_MS) this.drag(at);
        } else if (this.scrolling && this.pointers.size === 2) {
            const [one, other] = [...this.pointers.values()] as [Point, Point];
            this.send({
                type: 'wheel',
                x: (one.x + other.x) / 2,
                y: (one.y + other.y) / 2,
                dx: (from.x - at.x) / 2,
                dy: (from.y - at.y) / 2,
            });
        }
    }

    /** 指针抬起。 */
    up(id: number, at: Point): void {
        if (this.path) this.press(id);
        if (this.pressing === id) {
            this.drag(at);
            this.release(at);
        }
        this.leave(id);
    }

    /** 系统收走了指针，例如切去了别的 App：没按下的不算，按着的在最后的位置松开。 */
    cancel(id: number): void {
        this.forget();
        const at = this.pointers.get(id);
        if (at && this.pressing === id) this.release(at);
        this.leave(id);
    }

    private press(id: number): void {
        const [start, ...rest] = this.path!;
        this.forget();
        this.pressing = id;
        this.send({ type: 'mouse', action: 'down', ...start! });
        for (const at of rest) this.drag(at);
    }

    private drag(at: Point): void {
        this.lastMove = Date.now();
        this.send({ type: 'mouse', action: 'move', pressed: true, ...at });
    }

    private release(at: Point): void {
        this.pressing = null;
        this.send({ type: 'mouse', action: 'up', ...at });
    }

    private forget(): void {
        clearTimeout(this.timer);
        this.path = null;
    }

    private leave(id: number): void {
        this.pointers.delete(id);
        if (this.pointers.size === 0) this.scrolling = false;
    }

    private async flush(): Promise<void> {
        this.sending = true;
        while (this.waiting.length > 0) await this.deliver(this.waiting.splice(0, BATCH));
        this.sending = false;
    }
}
