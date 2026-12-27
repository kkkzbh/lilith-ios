/**
 * 放大看图片：双指缩放，一条里有几张时左右翻，还能存下来或者发给别人。先用对话里的那份，原图下载好了再换上。电脑上用滚轮
 * 和键盘看，见 `photo-viewer.tsx`。
 */
import { effect, Image, platform, Scroll, signal, Text, untracked, View } from 'nsh';
import { Carousel, CarouselContent, CarouselItem, NavPage } from 'nsh/base';
import { room } from '../place';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { download, isHere, previewOf } from '../bot/downloads';
import { goBack } from '../routes';
import { IconButton } from '../ui/button';
import { TakeOut } from '../ui/take-out';
import { PhotoViewer } from './photo-viewer';

const LARGEST = 4;

export function PhotoPage(props: { files: readonly AppFile[]; index: number }) {
    return (
        <NavPage headerVisible={false} animation="shared" statusBar={{ foreground: 'light' }}>
            {platform.desktop ? <PhotoViewer {...props} /> : <Album {...props} />}
        </NavPage>
    );
}

function Album(props: { files: readonly AppFile[]; index: number }) {
    const { files } = untracked(() => ({ files: props.files }));
    const index = signal(untracked(() => props.index));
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
                            />
                        </CarouselItem>
                    ))}
                </CarouselContent>
            </Carousel>
            <View
                class="absolute top-0 right-4 left-4 flex-row items-center gap-2"
                style={{
                    paddingTop: 'calc(env(safe-area-inset-top) + 8px)',
                    pointerEvents: 'box-none',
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
function Photo(props: { file: AppFile; shown: boolean; near: boolean }) {
    const original = signal<string | null>(null);
    effect(() => {
        const { url, preview } = props.file;
        if (!props.near || untracked(original) !== null) return;
        if (!preview || url === preview.url) return;
        download(connected(), url).then(original.set, (error) =>
            console.warn(`原图没下载下来：${String(error)}`),
        );
    });
    const src = () => original() ?? previewOf(connected(), props.file)();
    const size = () => {
        const { width, height } = room();
        const shown = props.file.preview ?? { width: 1, height: 1 };
        const scale = Math.min(width / shown.width, height / shown.height);
        return { width: shown.width * scale, height: shown.height * scale };
    };
    return (
        // 翻走以后缩回原来的大小
        <Scroll
            maximumZoomScale={LARGEST}
            zoomScale={props.shown ? undefined : 1}
            style={{ flex: 1 }}
        >
            <View class="items-center justify-center" style={room()}>
                <Image
                    src={src() ?? undefined}
                    accessibilityLabel={props.file.name}
                    sharedElement={props.shown ? `photo-${props.file.id}` : undefined}
                    style={{ ...size(), objectFit: 'contain' }}
                />
            </View>
        </Scroll>
    );
}
