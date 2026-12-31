/** 她的头像：不动的 {@link Face}，和叠着会动的她的 {@link Portrait}。对话和首页上的戴着桌面上选的配饰，别处的都是平时的样子。 */
import { cleanup, Image, reduceMotion, signal, View } from 'nsh';
import { agent, connected } from '../bot/chat';
import { packedPortrait, picture } from '../bot/downloads';
import { dressed, trinkets } from '../figure/her';
import { Figure } from '../portrait/figure';
import { look, mood, present, reaction, talking } from '../portrait/live';
import { onceDrawn } from './drawn';
import { Icon } from './icon';

/** 抠好的图按 1.5 倍摆，头顶露在圆外，见约定。 */
const cutout = (size: number) => ({
    position: 'absolute' as const,
    left: -size / 4,
    bottom: 0,
    width: size * 1.5,
    height: size * 1.5,
});

/** Bot 没有头像。 */
export const plain = () => agent() !== null && agent()!.avatar === null;

/** 不动的头像用的图；没有头像、还没下载好又没有随包带上的时为 null。 */
export function faceImage(): { readonly src: string; readonly cutout: boolean } | null {
    const avatar = agent()?.avatar;
    const src = avatar ? picture(connected(), avatar.url)() : null;
    if (src) return { src, cutout: avatar!.cutout };
    const packed = packedPortrait();
    return packed && !plain() ? { src: packed, cutout: true } : null;
}

/** 不动的头像。她自己的还没下载好时用随包带上的；Bot 没有头像时才是一颗星。 */
export function Face(props: {
    size: number;
    /** 没有颜色。 */
    faded?: boolean;
    /** 戴着配饰。 */
    dressed?: boolean;
    /** 占着位置、不显示。 */
    hidden?: boolean;
    /** 图画出来了。 */
    onDrawn?: () => void;
}) {
    const image = () => {
        const one = faceImage();
        // 自己放的图片没法戴
        const src = props.dressed && one?.cutout ? dressed() : null;
        return src === null ? one : { src, cutout: true };
    };
    return (
        <View style={{ width: props.size, height: props.size, opacity: props.hidden ? 0 : 1 }}>
            <If when={plain()}>
                <View class="flex-1 items-center justify-center rounded-full bg-accent">
                    <Icon name="spark" size={props.size * 0.54} class="tint-primary" />
                </View>
            </If>
            <If when={image()}>
                {(one) => (
                    <Image
                        src={one().src}
                        accessible={false}
                        fadeDuration={0}
                        onLoadEnd={() => props.onDrawn?.()}
                        style={{
                            ...(one().cutout
                                ? cutout(props.size)
                                : {
                                      width: props.size,
                                      height: props.size,
                                      borderRadius: props.size / 2,
                                  }),
                            objectFit: 'cover',
                            filter: props.faded ? 'grayscale(1)' : undefined,
                        }}
                    />
                )}
            </If>
        </View>
    );
}

/**
 * 会动的她叠在静态图上：画出第一帧之前、手机画不了时，看到的都是静态图。
 *
 * `moves`：动作文件在本机的地址，见 `portrait/live.ts`；她在别处画着、没有会动的她时为 null。`onDrawn`：静态图画出来了。
 */
export function Portrait(props: { size: number; moves: string | null; onDrawn?: () => void }) {
    const faded = () => mood() === 'offline';
    /** 会动的画出来以后静态图就藏起来：两张不会一模一样，动起来时下面的会露出来。 */
    const alive = signal(false);
    const moving = () => (reduceMotion() ? null : props.moves);
    return (
        <View style={{ width: props.size, height: props.size }}>
            <Face
                size={props.size}
                faded={faded()}
                dressed
                hidden={alive() && moving() !== null}
                onDrawn={props.onDrawn}
            />
            <If when={moving()}>
                {(src) => {
                    // 去别处画了再回来，是重新读的一个，又要等它的第一帧
                    let cancel = () => {};
                    cleanup(() => {
                        cancel();
                        alive.set(false);
                    });
                    return (
                        <Figure
                            testID="figure"
                            src={src()}
                            mood={mood()}
                            react={reaction()}
                            look={look()}
                            talking={talking()}
                            trinkets={trinkets()}
                            playing={present()}
                            faded={faded()}
                            // 报的时候第一帧还没上屏，马上藏掉静态图会空一帧
                            onReady={() => (cancel = onceDrawn(() => alive.set(true)))}
                            onFailed={({ message }) => console.warn(`会动的她画不出来：${message}`)}
                            style={{ ...cutout(props.size), pointerEvents: 'none' }}
                        />
                    );
                }}
            </If>
        </View>
    );
}
