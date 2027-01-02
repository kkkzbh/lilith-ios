/** 小图标，都是几笔的线条，颜色跟着文字走。 */
import { Image } from 'nsh';
import again from './icons/again.svg';
import alert from './icons/alert.svg';
import arrowDown from './icons/arrow-down.svg';
import arrowUp from './icons/arrow-up.svg';
import back from './icons/back.svg';
import check from './icons/check.svg';
import chevron from './icons/chevron.svg';
import close from './icons/close.svg';
import copy from './icons/copy.svg';
import down from './icons/down.svg';
import enter from './icons/enter.svg';
import expand from './icons/expand.svg';
import fold from './icons/fold.svg';
import hourglass from './icons/hourglass.svg';
import key from './icons/key.svg';
import leave from './icons/leave.svg';
import menu from './icons/menu.svg';
import muted from './icons/muted.svg';
import outward from './icons/outward.svg';
import pause from './icons/pause.svg';
import pen from './icons/pen.svg';
import play from './icons/play.svg';
import plus from './icons/plus.svg';
import react from './icons/react.svg';
import reply from './icons/reply.svg';
import save from './icons/save.svg';
import search from './icons/search.svg';
import share from './icons/share.svg';
import sound from './icons/sound.svg';
import spark from './icons/spark.svg';
import stop from './icons/stop.svg';
import time from './icons/time.svg';
import trash from './icons/trash.svg';
import undo from './icons/undo.svg';
import unfold from './icons/unfold.svg';
import up from './icons/up.svg';
import wallet from './icons/wallet.svg';
import zoomIn from './icons/zoom-in.svg';
import zoomOut from './icons/zoom-out.svg';

const ICONS = {
    again,
    alert,
    arrowDown,
    arrowUp,
    back,
    check,
    chevron,
    close,
    copy,
    down,
    enter,
    expand,
    fold,
    hourglass,
    key,
    leave,
    menu,
    muted,
    outward,
    pause,
    pen,
    play,
    plus,
    react,
    reply,
    save,
    search,
    share,
    sound,
    spark,
    stop,
    time,
    trash,
    undo,
    unfold,
    up,
    wallet,
    zoomIn,
    zoomOut,
};

export type IconName = keyof typeof ICONS;

/** `class` 里用 `tint-*` 定颜色。 */
export function Icon(props: { name: IconName; size?: number; class?: string }) {
    return (
        <Image
            src={ICONS[props.name]}
            accessible={false}
            // 安卓上图片默认淡入，换图标时会空一下
            fadeDuration={0}
            class={props.class ?? 'tint-foreground'}
            style={{ width: props.size ?? 22, height: props.size ?? 22 }}
        />
    );
}
