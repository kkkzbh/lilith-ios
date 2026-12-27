/** 消息和卡片里带的文件：图片直接显示，别的写名字。都画在纸上，只有线。 */
import { Image, platform, signal, Text, View, type ViewRef } from 'nsh';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { isHere, previewOf, receivedOf, view } from '../bot/downloads';
import { openFile, openPhotos } from '../routes';
import { IconButton } from '../ui/button';
import { InkIcon } from '../ui/ink-icon';
import { Press } from '../ui/press';
import { attempt, useSaving } from '../ui/take-out';
import { FileActions } from './file-actions';
import { iconOf, kindOf, sizeLabel } from './files';

/** 图片在前，别的一行一个。`end` 时靠右。 */
export function Attachments(props: { files: readonly AppFile[]; end?: boolean }) {
    const pictures = () => props.files.filter(({ preview }) => preview);
    const others = () => props.files.filter(({ preview }) => !preview);
    return (
        <>
            <If when={pictures().length > 0}>
                <View class={`flex-row flex-wrap gap-[6px] ${props.end ? 'justify-end' : ''}`}>
                    <Each of={pictures()} key={({ id }) => id}>
                        {(file) => <Picture file={file()} group={pictures()} />}
                    </Each>
                </View>
            </If>
            <Each of={others()} key={({ id }) => id}>
                {(file) => <Document file={file()} />}
            </Each>
        </>
    );
}

/** 单张图片最大多大；太窄的也留够看得清、点得准的大小。几张一起时裁成一样大的方块。 */
const PICTURE = { width: 290, height: 380, least: 72, together: 134 };

/** 一张图片，画在纸上，只有线。 */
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
                        openPhotos(group, group.indexOf(file));
                    }}
                    class="shrink cursor-zoom-in border-2 border-line bg-muted active:opacity-80"
                >
                    <Image
                        src={previewOf(connected(), props.file)() ?? undefined}
                        sharedElement={`photo-${props.file.id}`}
                        class="max-w-full"
                        style={{ ...size(), objectFit: 'cover' }}
                    />
                </Press>
            )}
        </FileActions>
    );
}

/** 电脑上点开就能看的几种，别的点了直接存下来；手机上都打开，由系统显示。 */
const VIEWABLE = /^(application\/pdf|text\/plain|audio\/(mpeg|ogg|wav)|video\/mp4)$/;

/** 下载时隔多久（毫秒）看一次收到了几成。 */
const LOOK_EVERY_MS = 200;

/** iPhone 上点开一个文件：下载好了交给系统看。正在下时再点一下，下好了也不打开。 */
function useViewing(file: () => AppFile) {
    /** 收到了几成；没在下时为 null。 */
    const got = signal<number | null>(null);
    let round = 0;
    const open = async (from?: ViewRef) => {
        const mine = ++round;
        if (got() !== null) return got.set(null);
        got.set(0);
        const looking = setInterval(() => {
            if (mine === round) got.set(receivedOf(file()));
        }, LOOK_EVERY_MS);
        await attempt('没打开', () => view(connected(), file(), from, () => mine === round));
        clearInterval(looking);
        if (mine === round) got.set(null);
    };
    return { got, open };
}

/** 不是图片的文件。 */
function Document(props: { file: AppFile }) {
    let row: ViewRef | undefined;
    const { step, save } = useSaving(() => props.file);
    const { got, open } = useViewing(() => props.file);
    const press = () => {
        if (platform.os === 'ios') void open(row);
        else if (!platform.desktop || VIEWABLE.test(props.file.mime)) openFile(props.file);
        else save();
    };
    const about = () => {
        if (step() === 'saved') return '已存到“下载”';
        if (got()) return `正在下载 ${Math.floor(got()! * 100)}%`;
        return `${kindOf(props.file)} · ${sizeLabel(props.file.size)}`;
    };
    return (
        <FileActions file={() => props.file}>
            {() => (
                <View
                    ref={(view) => (row = view)}
                    class="max-w-full flex-row items-stretch border-2 border-line bg-card"
                >
                    <Press
                        inset
                        // 还没送到的，Bot 那里打不开；iPhone 上看的是本机的那份
                        disabled={isHere(props.file) && platform.os !== 'ios'}
                        onPress={press}
                        class="group min-w-0 shrink flex-row items-center gap-[10px] py-2 pr-[14px] pl-3 active:bg-muted"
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
