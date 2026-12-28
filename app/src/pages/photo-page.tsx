/**
 * 放大看图片：双指缩放、点两下放大，一条里有几张时左右翻，还能存下来或者发给别人；点一下只留图片。往下拖、捏小就回到对话里
 * 的那一张。先用对话里的那份，原图下载好了再换上。电脑上用滚轮和键盘看，见 `photo-viewer.tsx`。
 */
import {
    computed,
    Image,
    platform,
    Scroll,
    type ScrollRef,
    type Signal,
    signal,
    Text,
    untracked,
    View,
} from 'nsh';
import { Carousel, CarouselContent, CarouselItem, NavPage } from 'nsh/base';
import { room } from '../place';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { isHere, missOf, picture, previewOf } from '../bot/downloads';
import { goBack } from '../routes';
import { IconButton } from '../ui/button';
import { TakeOut } from '../ui/take-out';
import { EITHER_WAY } from './frame';
import { Missed, PhotoViewer } from './photo-viewer';

const LARGEST = 4;
/** 点两下放到多大。 */
const CLOSER = 2.5;
/** 点一下以后等这么久（毫秒），没有第二下才算点了一下。 */
const TWICE_MS = 280;
/** iPhone 上由系统从对话里的那张图放大出来，跟着手指缩回去；别的系统上自己画。 */
const ZOOMS = platform.os === 'ios';

export function PhotoPage(props: { files: readonly AppFile[]; index: number }) {
    const index = signal(untracked(() => props.index));
    /** 点了一下，只留图片。 */
    const plain = signal(false);
    return (
        <NavPage
            headerVisible={false}
            animation={ZOOMS ? undefined : 'shared'}
            ios={{ zoomTransition: `photo-${props.files[index()]!.id}`, ...EITHER_WAY }}
            statusBar={{ foreground: 'light', hidden: plain() }}
        >
            {platform.desktop ? (
                <PhotoViewer {...props} />
            ) : (
                <Album files={props.files} index={index} plain={plain} />
            )}
        </NavPage>
    );
}

function Album(props: {
    files: readonly AppFile[];
    index: Signal<number>;
    plain: Signal<boolean>;
}) {
    const { files, index, plain } = untracked(() => ({ ...props }));
    const current = () => files[index()]!;
    return (
        <View class="flex-1 bg-black">
            <Carousel
                index={index()}
                onChange={({ index: next }) => index.set(next)}
                accessibilityLabel="图片"
                class="flex-1"
            >
                <CarouselContent class="flex-1">
                    {files.map((file, at) => (
                        <CarouselItem accessibilityLabel={file.name} class="w-full">
                            <Photo
                                file={file}
                                shown={index() === at}
                                near={Math.abs(index() - at) <= 1}
                                onTap={() => plain.set(!plain())}
                            />
                        </CarouselItem>
                    ))}
                </CarouselContent>
            </Carousel>
            <View
                class="absolute top-0 right-0 left-0 flex-row items-center gap-2 transition-opacity duration-150"
                style={{
                    paddingTop: 'calc(env(safe-area-inset-top) + 8px)',
                    paddingLeft: 'calc(env(safe-area-inset-left) + 16px)',
                    paddingRight: 'calc(env(safe-area-inset-right) + 16px)',
                    opacity: plain() ? 0 : 1,
                    pointerEvents: plain() ? 'none' : 'box-none',
                }}
            >
                <View class="flex-1">
                    <If when={files.length > 1}>
                        <Text class="text-[14px] text-white">
                            {`${index() + 1} / ${files.length}`}
                        </Text>
                    </If>
                </View>
                {/* 刚发出、还没传上去的，本来就在这台设备里 */}
                <If when={!isHere(current())}>
                    <View class="rounded-full bg-card">
                        <TakeOut file={current()} />
                    </View>
                </If>
                <View class="rounded-full bg-card">
                    <IconButton icon="close" label="关闭" onPress={goBack} />
                </View>
            </View>
        </View>
    );
}

/** `shown`：正在看这张；`near`：正在看它或者旁边一张，原图只为这几张下载。 */
function Photo(props: { file: AppFile; shown: boolean; near: boolean; onTap: () => void }) {
    /** 看过一次就接着用原图，翻到旁边去也不换回来。 */
    let seen = false;
    const wanted = computed(() => (seen ||= props.near));
    const original = () => {
        const { url, preview, size } = props.file;
        if (!wanted() || !preview || url === preview.url) return null;
        return picture(connected(), url, size)();
    };
    let scroll: ScrollRef | undefined;
    let scale = 1;
    let single: ReturnType<typeof setTimeout> | undefined;
    /** 点一下、点两下；点两下时把点的那一处放到中间，再点两下缩回去。 */
    const press = (x: number, y: number) => {
        if (single === undefined) {
            single = setTimeout(() => {
                single = undefined;
                props.onTap();
            }, TWICE_MS);
            return;
        }
        clearTimeout(single);
        single = undefined;
        scroll?.zoomTo(scale > 1.01 ? { scale: 1 } : { scale: CLOSER, x, y });
    };
    const src = () => original() ?? previewOf(connected(), props.file)();
    const size = () => {
        const { width, height } = room();
        const shown = props.file.preview ?? { width: 1, height: 1 };
        const scale = Math.min(width / shown.width, height / shown.height);
        return { width: shown.width * scale, height: shown.height * scale };
    };
    return (
        <View class="flex-1">
            {/* 翻走以后缩回原来的大小 */}
            <Scroll
                ref={scroll}
                onScroll={({ zoomScale }) => (scale = zoomScale)}
                maximumZoomScale={LARGEST}
                zoomScale={props.shown ? undefined : 1}
                style={{ flex: 1 }}
            >
                <View
                    class="items-center justify-center"
                    accessibilityLabel={props.file.name}
                    style={room()}
                    onPress={({ position: { x, y } }) => press(x, y)}
                >
                    <Image
                        src={src() ?? undefined}
                        sharedElement={props.shown && !ZOOMS ? `photo-${props.file.id}` : undefined}
                        style={{ ...size(), objectFit: 'contain' }}
                    />
                </View>
            </Scroll>
            <If when={original() === null ? missOf(props.file) : null}>
                {(how) => <Missed file={props.file} how={how()} />}
            </If>
        </View>
    );
}
