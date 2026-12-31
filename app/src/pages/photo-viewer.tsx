/**
 * 电脑上放大看图片：先整张放进窗口，小图不放大；滚轮以指着的地方为中心缩放，双击
 * 在整张和原来大小之间换，放大了能拖；一条里有几张时左右换，到头从另一头接上；点图片外面、按 Esc 关掉。
 */
import {
    computed,
    effect,
    type GestureResponderEvent,
    Image,
    keymap,
    type PixelSize,
    type Point,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
    type WheelEvent,
} from 'nsh';
import { room as roomSize } from '../place';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import {
    fetchAgain,
    isHere,
    type Miss,
    MISSED,
    missOf,
    openOutside,
    picture,
    previewOf,
} from '../bot/downloads';
import { sizeLabel } from '../chat/files';
import { goBack } from '../routes';
import { DragStrip, headroom } from '../ui/top-row';
import { hint } from '../ui/hint';
import { Icon, type IconName } from '../ui/icon';
import { ZOOM } from '../ui/motion';
import { Press } from '../ui/press';
import { attempt, useSaving } from '../ui/take-out';
import { turned } from '../ui/wheel';

/** 最大放大几倍，按钮和键盘一次放大多少。 */
const [LARGEST, STEP] = [8, 1.5];
/** 动得比这远才算拖，不算点；两次点隔得不比这久（毫秒）算双击。 */
const [DRAGGED, DOUBLE_MS] = [4, 400];
/** 比这窄就不放缩放的按钮，图片也多占一点。 */
const NARROW = 640;
const CENTER: Point = { x: 0, y: 0 };

export function PhotoViewer(props: { files: readonly AppFile[]; index: number }) {
    const { files } = untracked(() => ({ files: props.files }));
    const index = signal(untracked(() => props.index));
    const file = () => files[index()]!;
    const several = files.length > 1;
    const go = (by: 1 | -1) => index.update((at) => (at + by + files.length) % files.length);

    /** 图片放在里面的那一块，四边留多少；上面是标题和按钮。 */
    const inset = () =>
        roomSize().width <= NARROW
            ? { top: 64 + headroom(), side: 8, bottom: 8 }
            : { top: 64 + headroom(), side: several ? 80 : 32, bottom: 32 };
    const room = () => {
        const { width, height } = roomSize();
        const { top, side, bottom } = inset();
        return { width: width - side * 2, height: height - top - bottom };
    };

    /** 原图，下载好了才有；在那之前放着对话里的那份。 */
    const original = computed(() => {
        const { url, preview, size } = file();
        if (isHere(file())) return url;
        return preview ? picture(connected(), url, size)() : null;
    });
    /** 原图多大；还不知道时按对话里的那份算。 */
    const natural = signal<PixelSize>({ width: 1, height: 1 });
    const fit = () => {
        const { width, height } = natural();
        return Math.min(1, room().width / width, room().height / height);
    };
    /** 放大到几倍；整张放进窗口时为 null，跟着窗口变。 */
    const zoomed = signal<number | null>(null);
    const scale = () => zoomed() ?? fit();
    /** 图片的正中离那一块的正中多远。 */
    const offset = signal(CENTER);
    const dragging = signal(false);
    const shown = () => ({
        width: natural().width * scale(),
        height: natural().height * scale(),
    });
    const wider = () => shown().width > room().width + 1 || shown().height > room().height + 1;

    effect(() => {
        const { preview } = file();
        untracked(() => {
            natural.set(preview ?? { width: 1, height: 1 });
            zoomed.set(null);
            offset.set(CENTER);
        });
    });
    /** 原图到了，换上时看着还是一样大。 */
    const measured = (size: PixelSize) => {
        if (original() === null || size.width === natural().width) return;
        const before = natural().width;
        natural.set(size);
        zoomed.update((times) => times && Math.min(LARGEST, (times * before) / size.width));
    };

    /** 图片不离开那一块；比它小的那一边居中。 */
    const kept = ({ x, y }: Point, times: number): Point => {
        const far = (long: number, most: number) => Math.max(0, (long * times - most) / 2);
        const [right, down] = [
            far(natural().width, room().width),
            far(natural().height, room().height),
        ];
        return {
            x: Math.min(right, Math.max(-right, x)),
            y: Math.min(down, Math.max(-down, y)),
        };
    };
    // 窗口变小了，放大着的图片也不离开那一块
    effect(() => {
        const next = kept(untracked(offset), scale());
        untracked(() => offset.set(next));
    });

    let photo: ViewRef | undefined;
    const reset = () => {
        photo?.animateLayout(ZOOM);
        zoomed.set(null);
        offset.set(CENTER);
    };
    /** 放大到 `next` 倍，`point` 下面的那一处不动。 */
    const zoomTo = (next: number, point = CENTER, smooth = true) => {
        const target = Math.min(LARGEST, Math.max(fit(), next));
        const ratio = target / scale();
        const { x, y } = offset();
        if (smooth) photo?.animateLayout(ZOOM);
        zoomed.set(target <= fit() ? null : target);
        offset.set(
            kept(
                { x: point.x - (point.x - x) * ratio, y: point.y - (point.y - y) * ratio },
                target,
            ),
        );
    };
    /** 窗口里的一处，离那一块的正中多远。 */
    const from = ({ x, y }: Point): Point => {
        const { top, side } = inset();
        return { x: x - side - room().width / 2, y: y - top - room().height / 2 };
    };
    const hits = ({ x, y }: Point) =>
        Math.abs(x - offset().x) <= shown().width / 2 &&
        Math.abs(y - offset().y) <= shown().height / 2;
    const wheel = (event: WheelEvent) =>
        zoomTo(scale() * Math.exp(-turned(event) * 0.0015), from(event.position), false);

    /** 这一次按下从哪里开始、动过没有。 */
    let press = { at: CENTER, offset: CENTER, moved: false };
    /** 上一次点在图片上是什么时候。 */
    let clicked = -Infinity;
    const grab = ({ pageX, pageY }: GestureResponderEvent) => {
        press = { at: { x: pageX, y: pageY }, offset: offset(), moved: false };
    };
    const drag = ({ pageX, pageY }: GestureResponderEvent) => {
        const [x, y] = [pageX - press.at.x, pageY - press.at.y];
        if (!press.moved && Math.hypot(x, y) < DRAGGED) return;
        press.moved = true;
        if (!wider()) return;
        dragging.set(true);
        offset.set(kept({ x: press.offset.x + x, y: press.offset.y + y }, scale()));
    };
    const release = () => {
        dragging.set(false);
        if (press.moved) return;
        const point = from(press.at);
        if (!hits(point)) return goBack();
        const again = Date.now() - clicked < DOUBLE_MS;
        clicked = again ? -Infinity : Date.now();
        if (!again) return;
        if (zoomed() !== null) reset();
        else zoomTo(fit() < 0.75 ? 1 : fit() * 2, point);
    };

    let root: ViewRef | undefined;
    effect(() => root?.focus());
    keymap.bind(
        { escape: goBack, left: () => go(-1), right: () => go(1), '0': reset },
        { when: 'always' },
    );
    const [closer, farther] = [() => zoomTo(scale() * STEP), () => zoomTo(scale() / STEP)];
    keymap.bind(
        { plus: closer, '=': closer, 'shift+=': closer, '-': farther },
        { when: 'always', repeat: true },
    );

    const { step, save } = useSaving(file);
    const about = () =>
        [
            original() === null ? '' : `${natural().width} × ${natural().height}`,
            sizeLabel(file().size),
            several ? `${index() + 1} / ${files.length}` : '',
        ]
            .filter(Boolean)
            .join(' · ');
    const place = () => {
        const { width, height } = shown();
        return {
            width,
            height,
            left: inset().side + (room().width - width) / 2 + offset().x,
            top: inset().top + (room().height - height) / 2 + offset().y,
        };
    };
    return (
        <View ref={root} focusable accessibilityLabel={file().name} class="flex-1 bg-background">
            <View
                testID="photo"
                class="flex-1 overflow-hidden bg-[#0a0b0e]/92 select-none"
                style={{ cursor: dragging() ? 'grabbing' : wider() ? 'grab' : 'auto' }}
                onWheel={wheel}
                onPinch={({ delta, position }) =>
                    zoomTo(scale() * (1 + delta), from(position), false)
                }
                onStartShouldSetResponder={() => true}
                onResponderGrant={grab}
                onResponderMove={drag}
                onResponderRelease={release}
                onResponderTerminate={() => dragging.set(false)}
            >
                <View
                    ref={photo}
                    class="absolute"
                    style={{ ...place(), boxShadow: '0 8px 40px rgba(0, 0, 0, 0.45)' }}
                >
                    <Image
                        testID="shown"
                        src={original() ?? previewOf(connected(), file())() ?? undefined}
                        placeholder={previewOf(connected(), file())() ?? undefined}
                        accessibilityLabel={file().name}
                        fadeDuration={0}
                        sharedElement={`photo-${file().id}`}
                        onLoad={({ size }) => measured(size)}
                        style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            cursor: wider() ? undefined : 'zoom-in',
                        }}
                    />
                </View>
            </View>
            <If when={original() === null ? missOf(file()) : null}>
                {(how) => <Missed file={file()} how={how()} />}
            </If>
            <View
                class="absolute top-0 right-0 left-0 flex-row items-center gap-3 bg-linear-to-b from-[#0a0b0e]/70 to-[#0a0b0e]/0 pr-3 pb-[10px] pl-5"
                style={{ paddingTop: 10 + headroom(), pointerEvents: 'box-none' }}
            >
                <View class="min-w-0 flex-1 gap-px" style={{ pointerEvents: 'none' }}>
                    <Text
                        class="text-[14px] leading-[20px] font-medium text-[#f3f4f6]"
                        style={{ numberOfLines: 1 }}
                    >
                        {file().name}
                    </Text>
                    <Text class="text-[12px] leading-[18px] text-[#f3f4f6]/60 tabular-nums">
                        {about()}
                    </Text>
                </View>
                <View class="flex-row items-center gap-[2px]">
                    <If when={roomSize().width > NARROW}>
                        <Tool
                            icon="zoomOut"
                            label="缩小"
                            keys="-"
                            disabled={zoomed() === null}
                            onPress={farther}
                        />
                        <Press
                            accessibilityLabel="整图显示"
                            tooltip={hint(() => '整图显示（0）')}
                            onPress={reset}
                            class="h-9 min-w-[52px] items-center justify-center rounded-[8px] hover:bg-white/10"
                        >
                            <Text class="text-[13px] text-[#f3f4f6]/85 tabular-nums">
                                {`${Math.round(scale() * 100)}%`}
                            </Text>
                        </Press>
                        <Tool
                            icon="zoomIn"
                            label="放大"
                            keys="+"
                            disabled={scale() >= LARGEST}
                            onPress={closer}
                        />
                        <View class="mx-[6px] h-5 w-px bg-white/16" />
                    </If>
                    <Tool
                        icon="outward"
                        label="用默认程序打开"
                        onPress={() =>
                            void attempt('打开失败', () => openOutside(connected(), file()))
                        }
                    />
                    <Tool
                        icon={step() === 'saved' ? 'check' : 'save'}
                        label={step() === 'saved' ? '已存到“下载”' : '下载'}
                        disabled={step() === 'busy'}
                        onPress={save}
                    />
                    <Tool icon="close" label="关闭" keys="Esc" onPress={goBack} />
                </View>
            </View>
            <DragStrip />
            {several && <Turn icon="back" label="上一张" onPress={() => go(-1)} />}
            {several && <Turn icon="chevron" label="下一张" onPress={() => go(1)} />}
        </View>
    );
}

/** 一张都没下载下来，没有能看的。 */
export function Missed(props: { file: AppFile; how: Miss }) {
    return (
        <View
            class="absolute inset-0 items-center justify-center gap-2"
            style={{ pointerEvents: 'box-none' }}
        >
            <Text class="text-[14px] leading-[20px] text-[#f3f4f6]/60">{MISSED[props.how]}</Text>
            <If when={props.how === 'lost'}>
                <Press
                    onPress={() => fetchAgain(props.file)}
                    class="rounded-full bg-white/10 px-4 py-[7px] hover:bg-white/20"
                >
                    <Text class="text-[14px] leading-[20px] font-medium text-[#f3f4f6]">重试</Text>
                </Press>
            </If>
        </View>
    );
}

/** 标题栏里的一个按钮，`keys` 是按哪个键也一样。 */
function Tool(props: {
    icon: IconName;
    label: string;
    keys?: string;
    disabled?: boolean;
    onPress: () => void;
}) {
    return (
        <Press
            accessibilityLabel={props.label}
            tooltip={hint(() => (props.keys ? `${props.label}（${props.keys}）` : props.label))}
            disabled={props.disabled}
            onPress={props.onPress}
            class={`h-9 w-9 items-center justify-center rounded-[8px] disabled:opacity-35 ${props.disabled ? '' : 'hover:bg-white/10'}`}
        >
            <Icon name={props.icon} size={18} class="tint-[#f3f4f6]/85" />
        </Press>
    );
}

/** 两边换一张的圆按钮。 */
function Turn(props: { icon: 'back' | 'chevron'; label: string; onPress: () => void }) {
    const narrow = () => roomSize().width <= NARROW;
    const size = () => (narrow() ? 36 : 44);
    const edge = () => (narrow() ? 8 : 20);
    return (
        <Press
            accessibilityLabel={props.label}
            tooltip={hint(() => `${props.label}（${props.icon === 'back' ? '←' : '→'}）`)}
            onPress={props.onPress}
            class={`absolute items-center justify-center rounded-full ${narrow() ? 'bg-black/35' : 'bg-white/10'} hover:bg-white/20`}
            style={{
                width: size(),
                height: size(),
                top: (roomSize().height - size()) / 2,
                ...(props.icon === 'back' ? { left: edge() } : { right: edge() }),
            }}
        >
            <Icon name={props.icon} size={24} class="tint-white" />
        </Press>
    );
}
