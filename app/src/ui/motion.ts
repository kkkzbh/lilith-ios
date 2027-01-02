/**
 * 动效都在这里，界面里不另写时长；只有探头的她动作多，写在 `peek-figure.tsx`。数值照网页的。对方在系统里选了
 * 减弱动态效果时，都直接到位。
 *
 * 对话页里会变的东西：
 * - 新的一条：她的从左下角长出来，自己发的就是输入框变成气泡移过去、颜色跟着换，见 `chat/flight.tsx`，只有打开之后新到的才动，翻旧的不动；
 * - 发送和停下：按钮上的图标换掉，按下去缩小一点；
 * - 正在做什么：她从输入框后面探出头来，对话让出一条，做完缩回去再落回来；
 * - 头像：有事在做时一段光沿着外圈转；她自己的动作由 `lilith-native` 画；
 * - 点了要等一会儿才好的：面板底下一条斜纹往前走，别处是按钮里的星芒在呼吸；
 * - 她随口说的一句：从她那边放大出来；
 * - 对话滚到哪里、键盘升降：系统自己的动作，不另加；
 * - 宽窗口里右边那一栏：从右边滑进来，对话跟着让开，她的头像从顶上飞进去，中途再点就折返，见 `pages/side.ts`；
 * - 她去桌面和回来：头像缩没、长出来，名字跟着挪，见 `pages/presence.ts`；
 * - 她旁边的一页纸：以靠她那边为书脊翻开，最近的几条依次冒出来，见 `figure/paper.tsx`；
 * - 点开首页上的一张卡：卡滑到页面最上面、展成整张列表，返回时缩回原处，见 `blocks/headed.tsx`；点一行，内容在它
 *   下面展开；
 * - 任务：等对方回应的红点在跳，正在做的一圈在转，做完时画上勾；
 * - 设置：从图标那里圆着展开，占满窗口，换一类时底色滑过去，见 `pages/settings-layer.tsx`；
 * - 换主题和亮暗：一道影子扫过去，颜色慢慢变，见 `ui/appearance.ts`；
 * - 别的页面往里走一层：从右边推进来，返回时推出去，见 {@link PUSH}；
 * - 打开图片：从对话里的位置放大。
 */
import { type MotionSpec, platform, type TimingConfig, type ViewRef } from 'nsh';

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
/** 路上输入框的颜色隐去，露出气泡的。 */
export const SHED: MotionSpec = {
    keyframes: { opacity: [1, 0] },
    duration: 300,
    easing: 'easeInOut',
};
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
/** 鼠标指着才有的一小条。 */
export const APPEAR: MotionSpec = {
    keyframes: { opacity: [0, 1] },
    duration: 120,
    easing: 'easeOut',
};
/** 那一小条原地展开成一排表情，和收回来。 */
export const SPREAD = { type: 'spring', stiffness: 700, damping: 48, mass: 1 } as const;
/** 跳到的那一条亮一下，走完要 {@link GLOW_MS}。 */
export const GLOW_MS = 1_200;
export const GLOW: MotionSpec = {
    keyframes: { opacity: [0, { offset: 0.15, value: 1 }, { offset: 0.5, value: 1 }, 0] },
    duration: GLOW_MS,
    easing: 'easeInOut',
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
/**
 * 往里走一页：新的一页从右边滑进来，返回时滑出去。手机系统自己会这样推，手机上的浏览器从边上划着返回时也有自己的动作，
 * 都不用再说；电脑上不说就是直接换。
 */
export const PUSH = platform.desktop ? 'slide' : undefined;
/** 点开的一张卡滑到页面最上面、展成整张列表，返回时缩回去。 */
export const ENLARGE: Parameters<ViewRef['animateLayout']>[0] = {
    type: 'bezier',
    bezier: [0.22, 0.85, 0.2, 1],
    duration: 520,
};
/** 在一行下面展开和收起，走完要 {@link REVEAL_MS}。 */
export const REVEAL = { stiffness: 260, damping: 32, mass: 1 } as const;
export const REVEAL_MS = 420;
/** 鼠标指到标题栏上，前面的图标点一下头。 */
export const NOD: MotionSpec = {
    keyframes: {
        rotate: [0, { offset: 0.4, value: -10 }, 0],
        scale: [1, { offset: 0.4, value: 1.08 }, 1],
    },
    duration: 500,
    easing: [0.2, 0, 0, 1],
};
/** 等对方回应的红点一下一下地跳，正在做的一圈一直在转。慢，帧数低一些看不出来。 */
export const BEAT: MotionSpec = {
    keyframes: { scale: [1, 1.35, 1] },
    duration: 1_600,
    easing: 'easeInOut',
    iterations: Infinity,
};
export const SPIN: MotionSpec = {
    keyframes: { rotate: [0, 360] },
    duration: 1_800,
    easing: 'linear',
    iterations: Infinity,
};
/** 刚做完的一件画上勾。 */
export const TICK: MotionSpec = {
    keyframes: [
        { opacity: 0, scale: 0.4 },
        { opacity: 1, scale: 1 },
    ],
    duration: 400,
    easing: [0.2, 0.9, 0.3, 1.2],
};
/** 换了一类设置，内容从下面一点浮上来。 */
export const RISE: MotionSpec = {
    keyframes: [
        { opacity: 0, translateY: 8 },
        { opacity: 1, translateY: 0 },
    ],
    duration: 300,
    easing: [0.2, 0, 0, 1],
};
/** 设置从图标那里圆着展开，收回去时快一些；用户定的，展开不能太快。毫秒。 */
export const UNVEIL_MS = 650;
export const VEIL_MS = 550;
export const UNVEIL =
    'transition-[clip-path] duration-[650ms] ease-[cubic-bezier(0.45,0.05,0.45,0.95)]';
export const VEIL = 'transition-[clip-path] duration-[550ms] ease-[cubic-bezier(0.22,0.85,0.2,1)]';
/** 换主题和亮暗：颜色从原来的走到新的要多久（毫秒），走到几成按 {@link eased}；一道影子同时扫过去。 */
export const RECOLOR_MS = 500;
export const eased = (share: number): number => 1 - (1 - share) ** 3;
export const SWEEP: TimingConfig = { duration: 750, easing: [0.5, 0, 0.3, 1] };
/**
 * 她去桌面：头像缩没，名字晚一点挪到它的位置上；回来反过来，名字先让开，头像从小长大，略微回弹。对话顶上的一小条在她走了、
 * 侧栏收起以后才露出来。见 `pages/presence.ts`。
 */
export const LEAVE: TimingConfig = { duration: 380, easing: [0.5, 0, 0.8, 0.3] };
export const ARRIVE: TimingConfig = { duration: 500, delay: 120, easing: [0.2, 0.9, 0.3, 1.1] };
export const TAKE_PLACE: TimingConfig = { duration: 500, delay: 200, easing: [0.22, 0.85, 0.2, 1] };
export const MAKE_WAY: TimingConfig = { duration: 500, easing: [0.22, 0.85, 0.2, 1] };
export const SHOW_STRIP: TimingConfig = {
    duration: 420,
    delay: 220,
    easing: [0.2, 0.9, 0.3, 1.15],
};
export const HIDE_STRIP: TimingConfig = { duration: 300, easing: [0.2, 0, 0, 1] };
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
