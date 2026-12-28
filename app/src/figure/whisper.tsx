/**
 * 她身上的小输入框：鼠标移到她身上就浮出来，说一句不用展开对话，她出声回。点进来才要键盘，光是鼠标路过不打断对方；写了没发的
 * 和对话的输入框里是同一份，展开就接着写。
 */
import {
    cleanup,
    type ContextMenuEvent,
    createMotion,
    effect,
    type InputRef,
    Text,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import { currentWindow, Menu, type MenuItem } from 'nsh/desktop';
import { agent, send } from '../bot/chat';
import { attached, draft } from '../bot/draft';
import { awaited, foldWords, slowOnes, takeAway } from '../chat/bring';
import { place } from '../place';
import { takeSaid } from '../portrait/live';
import { Bubble } from '../ui/bubble';
import { IconButton } from '../ui/button';
import { EMERGE } from '../ui/motion';
import { Press } from '../ui/press';
import { giveKeyboardBack, talk } from './beside';
import { around, feet, held, place as frame, size, spots } from './desktop';
import { heedful, talkToHer } from './her';
import { over, stay, typing, wander, wave } from './hover';

/** 多宽多高，下边比她脚下高多少，离屏幕边至少多远。 */
const [WIDTH, TALL, RAISED, EDGE] = [290, 46, 14, 8];
/** 她没有这么高时，例如趴着，框会把她盖住大半：放到身子下面去，屏幕放不下的那一截才盖着她。 */
const LOW = 200;
/** 点进来以后，等窗口拿到键盘再放光标（毫秒）。 */
const FOCUS_MS = 50;
const EDITING: readonly MenuItem[] = [
    { role: 'cut', label: '剪切' },
    { role: 'copy', label: '复制' },
    { role: 'paste', label: '粘贴' },
    { type: 'separator' },
    { role: 'selectAll', label: '全选' },
];

export function Whisper() {
    const shown = () =>
        place() !== 'beside' && !held() && (over() || typing() || attached().length > 0);
    return <If when={shown()}>{() => <Box />}</If>;
}

function Box() {
    const motion = createMotion({ enter: EMERGE });
    const window = currentWindow();
    let field: InputRef | undefined;
    effect(() => {
        if (!typing()) return;
        heedful();
        window.focus();
        const timer = setTimeout(() => field?.focus(), FOCUS_MS);
        return () => clearTimeout(timer);
    });
    // 展开了对话，或者被拎起来了：再露出来时不去抢键盘
    cleanup(() => typing.set(false));
    window.on('focusChange', ({ focused }) => {
        // 对方转到别处去了，没发的留着
        if (!focused) typing.set(false);
    });
    /** 没点进来就按了右键：剪贴板只给拿着键盘的窗口看，所以先点进来，再打开菜单。 */
    const openMenu = async ({ pagePosition }: ContextMenuEvent) => {
        typing.set(true);
        await new Promise((ready) => setTimeout(ready, 2 * FOCUS_MS));
        if (typing()) await Menu.popup(EDITING, pagePosition);
    };
    const leave = () => {
        typing.set(false);
        giveKeyboardBack();
    };
    const submit = async () => {
        if (awaited() || !(await foldWords())) return;
        if (draft().trim() !== '' || attached().length > 0) talkToHer(() => send(takeSaid()));
        leave();
    };
    const at = () => {
        const [left, top, width, height] = spots()?.touch ?? [0, 0, 0, 0];
        const screen = around();
        const { x: from, width: wide } = screen ?? { x: 0, width: Infinity };
        const middle = feet().x + (left + width / 2) * size();
        const tall = frame()?.height ?? 0;
        /** 她的下边和屏幕的下边，离窗口的下边多远。 */
        const below = tall - feet().y - (top + height) * size();
        const floor = tall - (screen ? screen.y + screen.height : Infinity);
        const under = Math.max(0, floor + EDGE, below - TALL);
        return {
            left: Math.round(
                Math.max(from + EDGE, Math.min(middle - WIDTH / 2, from + wide - WIDTH - EDGE)),
            ),
            bottom: Math.round(height * size() < LOW ? under : below + RAISED),
        };
    };
    return (
        <View
            class="absolute"
            style={{ ...at(), width: WIDTH, ...motion.style }}
            onMouseEnter={stay}
            onMouseLeave={wander}
        >
            <View class="mb-[6px] flex-row flex-wrap gap-1">
                <Each of={attached()} key={({ key }) => key}>
                    {(one) => <Parcel name={one().name} onRemove={() => takeAway(one().key)} />}
                </Each>
                <Each of={slowOnes()} key={({ key }) => key}>
                    {(one) => (
                        <Parcel name={one().name} coming onRemove={() => takeAway(one().key)} />
                    )}
                </Each>
            </View>
            <Bubble
                tone="blank"
                shade={4.5}
                class="flex-row items-center py-1 pr-[7px] pl-[15.5px]"
            >
                <Input
                    ref={(view: InputRef) => (field = view)}
                    value={draft()}
                    onChange={({ value }) => draft.set(value)}
                    onTouchStart={() => typing.set(true)}
                    onContextMenu={typing() ? undefined : (event) => void openMenu(event)}
                    onSubmit={() => void submit()}
                    submitBehavior="submit"
                    onKeyPress={({ key }) => {
                        if (key !== 'Escape') return;
                        leave();
                        wave();
                    }}
                    accessibilityLabel={`对${agent()?.name ?? 'Lilith'}说`}
                    placeholder="说点什么"
                    class="min-w-0 flex-1 text-[15px] leading-[32px] text-foreground placeholder:text-muted-foreground"
                />
                <IconButton icon="expand" label="展开对话" onPress={talk} />
            </Bubble>
        </View>
    );
}

/** 拖过来的一个文件，点了拿掉；还在抄的淡一点。 */
function Parcel(props: { name: string; coming?: boolean; onRemove: () => void }) {
    return (
        <Press
            accessibilityLabel={`拿掉 ${props.name}`}
            onPress={props.onRemove}
            class={`max-w-full border-[1.5px] border-line bg-card px-3 py-[3px] ${props.coming ? 'opacity-55' : ''}`}
        >
            <Text class="text-[14px] leading-[20px] text-foreground" style={{ numberOfLines: 1 }}>
                {props.name}
            </Text>
        </Press>
    );
}
