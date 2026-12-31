/**
 * 她去了桌面，窗口里不给她留位子：侧栏首页上头像缩没了，名字挪到它原来的左边；对话顶上换成写着名字的一小条。回来时名字先
 * 让开，头像再长出来。
 *
 * 几个数值都由系统那边推动，中途又叫她回来，就从当时的样子折返。
 */
import { createAnimatedValue, effect, reduceMotion, signal, untracked } from 'nsh';
import { out as away } from '../figure/desktop';
import { unfolded } from '../routes';
import { ARRIVE, LEAVE, MAKE_WAY, SHOW_STRIP, HIDE_STRIP, TAKE_PLACE } from '../ui/motion';

/** 头像多大，0 是没有了。 */
export const grown = createAnimatedValue(1);
/** 名字挪过去了几成。 */
export const shifted = createAnimatedValue(0);
/** 对话顶上那一小条露出来几成。 */
export const strip = createAnimatedValue(0);

const herNow = signal(true);
const stripNow = signal(false);
/** 窗口里还画着她，缩没的路上也算。 */
export const herShown = () => !away() || herNow();
/** 对话顶上画着那一小条，淡出的路上也算；侧栏展开着就不用它。 */
export const stripShown = () => (away() && !unfolded()) || stripNow();

/** 从打开 App 起一直跟着；一开始就在桌面上的，直接是那个样子。在画窗口的部件里叫一次。 */
export function followPresence(): void {
    let gone = untracked(away);
    grown.set(gone ? 0 : 1);
    shifted.set(gone ? 1 : 0);
    herNow.set(!gone);
    effect(() => {
        const now = away();
        if (now === gone) return;
        gone = now;
        untracked(() => {
            if (reduceMotion()) {
                grown.set(now ? 0 : 1);
                shifted.set(now ? 1 : 0);
                herNow.set(!now);
                return;
            }
            // 她在的时候一直算画着，走的时候才等缩完
            herNow.set(true);
            void shifted.timing(now ? 1 : 0, now ? TAKE_PLACE : MAKE_WAY);
            void grown
                .timing(now ? 0 : 1, now ? LEAVE : ARRIVE)
                .then(({ finished }) => finished && herNow.set(!now));
        });
    });
    let shown = untracked(() => away() && !unfolded());
    strip.set(shown ? 1 : 0);
    stripNow.set(shown);
    effect(() => {
        const now = away() && !unfolded();
        if (now === shown) return;
        shown = now;
        untracked(() => {
            if (reduceMotion()) {
                strip.set(now ? 1 : 0);
                stripNow.set(now);
                return;
            }
            stripNow.set(true);
            void strip
                .timing(now ? 1 : 0, now ? SHOW_STRIP : HIDE_STRIP)
                .then(({ finished }) => finished && stripNow.set(now));
        });
    });
}
