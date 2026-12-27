/**
 * 她身上的小输入框：鼠标移到她身上就浮出来，说一句不用展开对话，她出声回。点进来才要键盘，光是鼠标路过不打断对方；写了没发的
 * 和对话的输入框里是同一份，展开就接着写。
 */
import { cleanup, createMotion, effect, type InputRef, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { currentWindow } from 'nsh/desktop';
import { agent, send } from '../bot/chat';
import { attached, draft } from '../bot/draft';
import { awaited, slowOnes, takeAway } from '../chat/bring';
import { place } from '../place';
import { takeSaid } from '../portrait/live';
import { Bubble } from '../ui/bubble';
import { IconButton } from '../ui/button';
import { EMERGE } from '../ui/motion';
import { Press } from '../ui/press';
import { giveKeyboardBack, talk } from './beside';
import { across, feet, held, place as frame, size, spots } from './desktop';
import { heedful, talkToHer } from './her';
import { over, stay, typing, wander } from './hover';

/** 多宽，下边比她脚下高多少，离屏幕边至少多远。 */
const [WIDTH, RAISED, EDGE] = [290, 14, 8];
/** 点进来以后，等窗口拿到键盘再放光标（毫秒）。 */
const FOCUS_MS = 50;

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
    // 对方转到别处去了，没发的留着
    window.on('focusChange', ({ focused }) => {
        if (!focused) typing.set(false);
    });
    const leave = () => {
        typing.set(false);
        giveKeyboardBack();
    };
    const submit = () => {
        if (awaited()) return;
        if (draft().trim() !== '' || attached().length > 0) talkToHer(() => send(takeSaid()));
        leave();
    };
    const at = () => {
        const [left, top, width, height] = spots()?.touch ?? [0, 0, 0, 0];
        const [from, to] = across() ?? [0, Infinity];
        const middle = feet().x + (left + width / 2) * size();
        return {
            left: Math.round(
                Math.max(from + EDGE, Math.min(middle - WIDTH / 2, to - WIDTH - EDGE)),
            ),
            bottom: Math.round(
                (frame()?.height ?? 0) - feet().y - (top + height) * size() + RAISED,
            ),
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
                    onSubmit={submit}
                    submitBehavior="submit"
                    onKeyDown={({ key }) => {
                        if (key === 'Escape') leave();
                    }}
                    accessibilityLabel={`对${agent()?.name ?? 'Bot'}说`}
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
