/**
 * 等现在的样子画出去一帧再做。
 *
 * 只等一次 `requestAnimationFrame` 不够：它在这一帧画之前就运行，刚摆上的样子还没算过就被换掉，过渡没有起点，直接跳到终点。
 *
 * @returns 不做了。
 */
export function onceDrawn(then: () => void): () => void {
    let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(then);
    });
    return () => cancelAnimationFrame(frame);
}
