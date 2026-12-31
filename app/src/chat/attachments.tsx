/** 消息和卡片里带的文件：图片直接显示，别的写名字。框和气泡一样圆，只有线，没有影子。 */
import { Image, type JSX, platform, signal, Text, View, type ViewRef } from 'nsh';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { fetchAgain, isHere, MISSED, missOf, previewOf, view } from '../bot/downloads';
import { openFile, openPhotos } from '../routes';
import { drawnLine, Edge, filling, FRAME } from '../ui/bubble';
import { IconButton } from '../ui/button';
import { InkIcon } from '../ui/ink-icon';
import { Press } from '../ui/press';
import { browse } from '../ui/browse';
import { receiving, useSaving } from '../ui/take-out';
import { FileActions } from './file-actions';
import { iconOf, kindOf, sizeLabel } from './files';

/** 图片在前，别的一行一个。`end` 时靠右，`mark` 是贴在最后一个角上的。 */
export function Attachments(props: {
    files: readonly AppFile[];
    end?: boolean;
    mark?: () => JSX.Element;
}) {
    const pictures = () => props.files.filter(({ preview }) => preview);
    const others = () => props.files.filter(({ preview }) => !preview);
    const last = () => others().at(-1) ?? pictures().at(-1);
    const marked = (file: () => AppFile, shown: JSX.Element) => (
        <View class="max-w-full shrink">
            {shown}
            <If when={file().id === last()?.id}>{props.mark?.()}</If>
        </View>
    );
    return (
        <>
            <If when={pictures().length > 0}>
                <View class={`flex-row flex-wrap gap-[6px] ${props.end ? 'justify-end' : ''}`}>
                    <Each of={pictures()} key={({ id }) => id}>
                        {(file) => marked(file, <Picture file={file()} group={pictures()} />)}
                    </Each>
                </View>
            </If>
            <Each of={others()} key={({ id }) => id}>
                {(file) => marked(file, <Document file={file()} />)}
            </Each>
        </>
    );
}

/** 单张图片最大多大；太窄的也留够看得清、点得准的大小。几张一起时裁成一样大的方块。 */
const PICTURE = { width: 290, height: 380, least: 72, together: 134 };

/** 一张图片。 */
function Picture(props: { file: AppFile; group: readonly AppFile[] }) {
    const size = () => {
        if (props.group.length > 1) return { width: PICTURE.together, height: PICTURE.together };
        const { width, height } = props.file.preview!;
        const scale = Math.min(PICTURE.width / width, PICTURE.height / height, 1);
        return {
            width: Math.max(PICTURE.least, Math.round(width * scale)),
            height: Math.max(PICTURE.least, Math.round(height * scale)),
        };
    };
    return (
        <FileActions file={() => props.file}>
            {() => (
                <Press
                    accessibilityLabel={props.file.name}
                    onPress={() => {
                        const { group, file } = props;
                        if (missOf(file)) return fetchAgain(file);
                        openPhotos(group, group.indexOf(file));
                    }}
                    class={`shrink bg-muted active:opacity-80 ${
                        missOf(props.file) ? 'group' : 'cursor-zoom-in'
                    }`}
                    style={{ padding: drawnLine(), borderRadius: FRAME.borderRadius }}
                >
                    <Image
                        src={previewOf(connected(), props.file)() ?? undefined}
                        sharedElement={`photo-${props.file.id}`}
                        class="max-w-full"
                        style={{ ...size(), objectFit: 'cover', borderRadius: filling() }}
                    />
                    <If when={missOf(props.file)}>
                        {(how) => (
                            <View class="absolute inset-0 items-center justify-center gap-1 overflow-hidden p-1">
                                <Text class="text-center text-[12px] leading-[18px] text-muted-foreground">
                                    {MISSED[how()]}
                                </Text>
                                <If when={how() === 'lost'}>
                                    <Text class="text-center text-[13px] leading-[18px] font-semibold text-foreground group-hover:underline">
                                        重试
                                    </Text>
                                </If>
                            </View>
                        )}
                    </If>
                    <Edge class="border-line" />
                </Press>
            )}
        </FileActions>
    );
}

/** 电脑上点开就能看的几种，别的点了直接存下来；手机上都打开，由系统显示。 */
const VIEWABLE = /^(application\/pdf|text\/plain|audio\/(mpeg|ogg|wav)|video\/mp4)$/;

/** iPhone 上点开一个文件：下载好了交给系统看。正在下时再点一下，下好了也不打开。 */
function useViewing(file: () => AppFile) {
    /** 收到了几成；没在下时为 null。 */
    const got = signal<number | null>(null);
    let round = 0;
    const open = async (from?: ViewRef) => {
        const mine = ++round;
        if (got() !== null) return got.set(null);
        got.set(0);
        const current = () => mine === round;
        await receiving(
            '打开失败',
            file(),
            (part) => current() && got.set(part),
            () => view(connected(), file(), from, current),
        );
        if (current()) got.set(null);
    };
    return { got, open };
}

/** 不是图片的文件。 */
function Document(props: { file: AppFile }) {
    let row: ViewRef | undefined;
    const saving = useSaving(() => props.file);
    const { step, save } = saving;
    const { got: viewed, open } = useViewing(() => props.file);
    const got = () => viewed() ?? (step() === 'busy' ? saving.got() : 0);
    const press = () => {
        // 浏览器自己会看文件，另开一页
        if (platform.os === 'web') {
            if (isHere(props.file)) save();
            else browse(connected().url(props.file.url));
        } else if (platform.os === 'ios') void open(row);
        else if (!platform.desktop || VIEWABLE.test(props.file.mime)) openFile(props.file);
        else save();
    };
    const about = () => {
        if (step() === 'saved') return '已存到“下载”';
        if (got() > 0) return `正在下载 ${Math.floor(got() * 100)}%`;
        return `${kindOf(props.file)} · ${sizeLabel(props.file.size)}`;
    };
    return (
        <FileActions file={() => props.file}>
            {() => (
                <View
                    ref={(view) => (row = view)}
                    class="max-w-full flex-row items-stretch border-line bg-card"
                    style={FRAME}
                >
                    <Press
                        inset
                        // 还没送到的，Bot 那里打不开；iPhone 上看的是本机的那份
                        disabled={isHere(props.file) && platform.os !== 'ios'}
                        onPress={press}
                        class="group min-w-0 shrink flex-row items-center gap-[10px] py-2 pr-4 pl-3 active:bg-muted"
                        style={{ borderRadius: filling() }}
                    >
                        <InkIcon name={iconOf(props.file)} size={26} />
                        <View class="min-w-0 shrink">
                            <Text
                                class="text-[14px] leading-[21px] text-foreground group-hover:underline"
                                style={{ numberOfLines: 1 }}
                            >
                                {props.file.name}
                            </Text>
                            <Text class="text-[12px] leading-[18px] text-muted-foreground">
                                {about()}
                            </Text>
                        </View>
                    </Press>
                    <If when={platform.desktop && !isHere(props.file)}>
                        <View
                            class={`justify-center pr-2 ${step() === 'busy' ? 'animate-pulse' : ''}`}
                        >
                            <IconButton
                                icon={step() === 'saved' ? 'check' : 'save'}
                                label={`保存 ${props.file.name}`}
                                disabled={step() === 'busy'}
                                onPress={save}
                            />
                        </View>
                    </If>
                </View>
            )}
        </FileActions>
    );
}
