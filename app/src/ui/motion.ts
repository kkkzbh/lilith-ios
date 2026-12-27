/**
 * 动效都在这里，界面里不另写时长；只有探头的她动作多，写在 `peek-figure.tsx`。数值照网页的。对方在系统里选了
 * 减弱动态效果时，都直接到位。
 *
 * 对话页里会变的东西：
 * - 新的一条：她的从左下角长出来，自己发的就是输入框变成气泡移过去，见 `chat/flight.tsx`，只有打开之后新到的才动，翻旧的不动；
 * - 发送和停下：按钮上的图标换掉，按下去缩小一点；
 * - 写了字：输入框换成对方气泡的颜色，和发出去的一个样子；
 * - 正在做什么：她从输入框后面探出头来，对话让出一条，做完缩回去再落回来；
 * - 头像：有事在做时一段光沿着外圈转；她自己的动作由 `lilith-native` 画；
 * - 点了要等一会儿才好的：面板底下一条斜纹往前走，别处是按钮里的星芒在呼吸，除此以外都不循环；
 * - 她随口说的一句：从她那边放大出来；
 * - 对话滚到哪里、键盘升降：系统自己的动作，不另加；
 * - 宽窗口里右边那一栏：从右边滑进来，对话跟着让开，她的头像从顶上飞进去，中途再点就折返，见 `pages/side.ts`；
 * - 她旁边的一页纸：以靠她那边为书脊翻开，最近的几条依次冒出来，见 `figure/paper.tsx`；
 * - 打开图片：从对话里的位置放大；打开网页：系统推入一页的动作。
 */
import type { MotionSpec, TimingConfig, ViewRef } from 'nsh';

/** 她新说的一句，从左下角长出来，结尾略微回弹。 */
export const GROW: MotionSpec = {
    keyframes: [
        { opacity: 0, scale: 0.4 },
        { opacity: 1, offset: 0.6 },
        { opacity: 1, scale: 1 },
    ],
    duration: 380,
    easing: [0.2, 0.9, 0.3, 1.2],
};
/** 发出的气泡从输入框移到对话里：和网页同一条曲线，起步快、收尾慢、不回弹，走完要 {@link SETTLE_MS}。 */
export const SETTLE = { type: 'spring', stiffness: 400, damping: 40, mass: 1 } as const;
export const SETTLE_MS = 500;
/** 气泡带着字离开以后，输入框里的提示才淡入。 */
export const REFILL: MotionSpec = {
    keyframes: [{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1 }],
    duration: 280,
    easing: 'linear',
};
/** 她随口说出声的一句，从尾巴那头放大出来。 */
export const SPOKEN: MotionSpec = {
    keyframes: [
        { opacity: 0, scale: 0.9 },
        { opacity: 1, offset: 0.67 },
        { opacity: 1, scale: 1 },
    ],
    duration: 240,
    easing: [0.2, 0, 0, 1],
};
/** 她身上浮出来的小输入框。 */
export const EMERGE: MotionSpec = {
    keyframes: [
        { opacity: 0, translateY: 6 },
        { opacity: 1, translateY: 0 },
    ],
    duration: 100,
    easing: [0, 0, 0.58, 1],
};
/** 换了一句话，或者没有字的一条。 */
export const FADE: MotionSpec = {
    keyframes: { opacity: [0, 1] },
    duration: 240,
    easing: [0.2, 0, 0, 1],
};
/** 星芒呼吸。 */
export const BREATHE: MotionSpec = {
    keyframes: { rotate: [0, 90, 180], scale: [1, 0.82, 1] },
    duration: 2_400,
    easing: [0.2, 0, 0, 1],
    iterations: Infinity,
};
/** 斜纹往前走一格，走完正好接上。 */
export const MARCH: MotionSpec = {
    keyframes: { translateX: [0, 24] },
    duration: 1_400,
    easing: 'linear',
    iterations: Infinity,
};
/** 光从左边扫到右边，路程比最长的一句再长一点。 */
export const SHIMMER: MotionSpec = {
    keyframes: { translateX: [0, 420] },
    duration: 2_200,
    easing: 'linear',
    iterations: Infinity,
};
/** 光沿着头像转一圈。 */
export const ORBIT: MotionSpec = {
    keyframes: { rotate: [0, 360] },
    duration: 1_800,
    easing: 'linear',
    iterations: Infinity,
};
/**
 * 对话给她让出一条，和她一起升起来；她先缩下去，对话再跟着落回来。
 *
 * @param by - 多让出多高，收回时是负的。
 */
export const makeRoom = (by: number): MotionSpec => ({
    keyframes: { translateY: [by, 0] },
    duration: 300,
    ...(by > 0 ? { easing: [0.2, 0.7, 0.2, 1] } : { easing: [0.4, 0, 0.3, 1], delay: 60 }),
});

/** 右边一栏展开和收起：和网页同一条曲线，比对话里的移动慢一档，走完要 {@link UNFOLD_MS}。 */
export const UNFOLD = { type: 'spring', stiffness: 196, damping: 28, mass: 1 } as const;
export const UNFOLD_MS = 650;
/** 看图时点按钮、双击放大和缩小；滚轮和拖动跟着手，不另加动作。 */
export const ZOOM: Parameters<ViewRef['animateLayout']>[0] = {
    type: 'bezier',
    bezier: [0.2, 0, 0, 1],
    duration: 220,
};
/** 她旁边的一页纸翻开和合上；翻到一半时，压在下面的那页再歪过去。 */
export const OPEN: TimingConfig = { duration: 520, easing: [0.2, 0.8, 0.2, 1] };
export const FOLD: TimingConfig = { duration: 280, easing: [0.5, 0, 0.8, 0.4] };
export const LEAN: TimingConfig = { duration: 400, delay: 300, easing: [0.2, 0.9, 0.3, 1.25] };
/** 她换了姿势，那页纸滑过去要多久（毫秒）。 */
export const GLIDE_MS = 260;
/** 纸翻开以后，最近的几条依次冒出来。 */
export const rise = (delay: number): MotionSpec => ({
    keyframes: [
        { opacity: 0, translateY: 14 },
        { opacity: 1, translateY: 0 },
    ],
    duration: 360,
    delay,
    easing: [0.2, 0.9, 0.3, 1.2],
});
