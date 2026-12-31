import { afterEach, expect, test } from 'nsh/test';
import { onceDrawn } from './drawn';

const real = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] as const;
let waiting = new Map<number, () => void>();
let count = 0;
const frame = () => {
    const due = [...waiting.values()];
    waiting = new Map();
    for (const run of due) run();
};
const stub = () => {
    globalThis.requestAnimationFrame = (run) => {
        waiting.set((count += 1), () => run(0));
        return count;
    };
    globalThis.cancelAnimationFrame = (id) => void waiting.delete(id as number);
};
afterEach(() => {
    [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = real;
    waiting = new Map();
});

test('现在的样子画出去一帧以后才做，中途可以不做', () => {
    stub();
    let done = 0;
    onceDrawn(() => (done += 1));
    frame();
    expect(done).toBe(0);
    frame();
    expect(done).toBe(1);

    const cancel = onceDrawn(() => (done += 1));
    frame();
    cancel();
    frame();
    expect(done).toBe(1);
});
