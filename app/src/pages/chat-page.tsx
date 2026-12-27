/** 对话：她的头像浮在上面，底下是对方打字的地方，中间都是说的话。样子以网页为准，见 Bot 的 `ChatView.vue`。 */
import {
    createMotion,
    effect,
    keyboardFrame,
    keymap,
    lifecycle,
    List,
    type ListRef,
    platform,
    safeArea,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { hasEarlier, lastSent, link, loadEarlier, problem, rows } from '../bot/chat';
import { listing } from '../chat/commands';
import { bringLocal } from '../chat/bring';
import { Composer, dragging, startWriting } from '../chat/composer';
import { Dock, dockRoom, placed } from '../chat/dock';
import { finding, goal, openFind } from '../chat/find';
import { FindBar } from '../chat/find-bar';
import { Message, selected } from '../chat/message';
import { COLUMN, Flights, FOOT, SIDE } from '../chat/flight';
import { usePeek } from '../chat/peek';
import { PeekFigure } from '../chat/peek-figure';
import { followTurns } from '../chat/turns';
import { look } from '../place';
import { chatShown, topPage } from '../routes';
import { Halftone } from '../ui/halftone';
import { makeRoom } from '../ui/motion';
import { Unreached } from './unreached';

/** 离底部不到这么远，就算停在底部。 */
const AT_END = 40;

export function ChatPage() {
    /** 没有底，只浮着气泡和输入框。 */
    const bare = () => look() === 'bubbles';
    let list: ListRef | undefined;
    followTurns(() => list);
    const peek = usePeek();
    // 自己发了一条，不管翻到哪里都回到底部
    effect(() => {
        if (lastSent()) list?.scrollToEnd({ animated: true });
    });
    // 让出一条时高度直接到位，停在底部的对话再从原来的地方滑过来；翻上去看时留在原处
    const slide = createMotion();
    let atEnd = true;
    /** 停在哪里，最多能翻到哪里，一屏多高。 */
    let at = { y: 0, end: 0, screen: 0 };
    let room = 0;
    effect(() => {
        const by = peek.room() - room;
        room += by;
        if (by !== 0 && atEnd) void slide.play(makeRoom(by));
    });
    /** 翻一屏，留一点接得上：顶上被头像盖着的那一段下一屏还看得到。 */
    const turn = (by: 1 | -1) => {
        const y = at.y + by * (at.screen - dockRoom());
        at.y = Math.max(0, Math.min(at.end, y));
        list?.scrollToOffset({ offset: at.y, animated: true });
    };
    effect(() => {
        if (platform.desktop && chatShown()) keymap.bind({ 'mod+f': openFind }, { when: 'always' });
    });
    // 找到的那一处可能在很远的地方，先到那一条，再由它自己露出那一处
    effect(() => {
        const spot = goal();
        const index = untracked(rows).findIndex(({ item }) => item.id === spot?.id);
        if (index >= 0) list?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    });
    let page: ViewRef | undefined;
    // 电脑上来到对话就能打字；光标已经在卡片的哪一格里时不抢。手机上不做，键盘会自己弹出来
    let writing = false;
    effect(() => {
        // 浮着时键盘多半在游戏里，点进来才要
        const here = topPage().page === 'chat' && lifecycle() === 'active' && look() !== 'bubbles';
        if (platform.desktop && here && !writing) startWriting();
    });
    return (
        <View
            ref={page}
            class={`flex-1 ${bare() ? '' : 'bg-background'}`}
            style={{
                paddingBottom: 'env(keyboard-inset-height)',
                pointerEvents: bare() ? 'box-none' : 'auto',
            }}
            onLayout={() => void placed(page!)}
            // 点了对话、选了字以后接着打字，还是写进输入框
            captureKeys="text"
            onFocusIn={() => (writing = true)}
            onFocusOut={() => (writing = false)}
            onFileDragEnter={() => dragging.set(true)}
            onFileDragLeave={() => dragging.set(false)}
            onFileDrop={(dropped) => {
                dragging.set(false);
                void bringLocal(dropped);
            }}
        >
            <If when={!bare()}>
                <Halftone />
            </If>
            {/* 飞过来的气泡从输入框上面出发，所以这一层盖着输入框 */}
            <View
                class="z-10 flex-1"
                // 手机上按住一条是菜单，不选字
                selectable={platform.desktop}
                onSelectionChange={selected.set}
                style={{ transform: slide.transform, pointerEvents: 'box-none' }}
            >
                {/* 列表等有了内容才放上来，一出来就停在底部；先放一个空的，内容到了要从头滚下去 */}
                <If
                    when={rows().length > 0}
                    else={
                        <If when={link() === 'online'} else={<Waiting />}>
                            <Greeting />
                        </If>
                    }
                >
                    <List
                        ref={list}
                        testID="messages"
                        each={rows()}
                        keyExtractor={({ item }) => item.id}
                        alignment="bottom"
                        // 停在底部时，来了新的、给她让出一条、键盘升起来，都跟着留在底部；翻上去看时不动
                        maintainVisibleContentPosition={{
                            autoscrollToBottomThreshold: AT_END,
                            animated: true,
                        }}
                        estimatedItemSize={64}
                        onLoadMoreAtStart={() => {
                            if (hasEarlier()) void loadEarlier();
                        }}
                        loadMoreAtStartThreshold={2}
                        keyboardDismissMode="interactive"
                        scrollbar={!bare()}
                        scrollEventThrottle={100}
                        onScroll={({ offset, contentSize, size }) => {
                            const end = contentSize.height - size.height;
                            at = { y: offset.y, end, screen: size.height };
                            atEnd = end - offset.y <= AT_END;
                        }}
                        contentStyle={{
                            paddingTop: dockRoom() - 24 + safeArea().top,
                            paddingHorizontal: SIDE,
                            paddingBottom: FOOT,
                        }}
                        // 给她让出一条时，翻到一半的对话到那里渐渐隐去
                        style={{
                            flex: 1,
                            maskImage: bare()
                                ? 'linear-gradient(to bottom, transparent, black 200px)'
                                : peek.room() > 0
                                  ? 'linear-gradient(to top, transparent, black 14px)'
                                  : undefined,
                            pointerEvents: bare() ? 'box-none' : 'auto',
                        }}
                    >
                        {(row) => <Message row={row} />}
                    </List>
                </If>
                <Flights />
            </View>
            {/* 命令列表开在对话上面，开着时要点得到 */}
            <View
                class={`px-4 ${listing() ? 'z-20' : ''}`}
                style={{
                    pointerEvents: 'box-none',
                    paddingTop: peek.room(),
                    // 键盘出来时，底部的横条已经被它盖住了
                    paddingBottom: 10 + (keyboardFrame().height > 0 ? 0 : safeArea().bottom),
                }}
            >
                <View class={COLUMN}>
                    <If when={problem()} else={<Speak peek={peek} onTurn={turn} />}>
                        {(message) => (
                            <Text class="py-3 text-center text-[15px] text-destructive">
                                {message()}
                            </Text>
                        )}
                    </If>
                </View>
            </View>
            <View class="absolute inset-0 z-10" style={{ pointerEvents: 'box-none' }}>
                <Dock />
            </View>
            <If when={finding() && chatShown()}>
                <FindBar onClose={startWriting} />
            </If>
        </View>
    );
}

/** 输入框，和扒在它边上的她。 */
function Speak(props: { peek: ReturnType<typeof usePeek>; onTurn: (by: 1 | -1) => void }) {
    return (
        <View>
            <Composer room={props.peek.room()} onTurn={props.onTurn} />
            <If when={props.peek.present()}>
                <PeekFigure peek={props.peek} />
            </If>
        </View>
    );
}

/** 还没有内容：正在连时先空着，连不上才说。 */
function Waiting() {
    return (
        <View class="flex-1 items-center justify-center px-6">
            <If when={link() === 'lost'}>
                <Unreached class="border-2 border-line bg-card px-[9px] py-[2px]" />
            </If>
        </View>
    );
}

/** 还没有对话时的问候，按时段变。 */
function Greeting() {
    const hour = new Date().getHours();
    const words =
        hour >= 5 && hour < 11
            ? '早上好'
            : hour >= 11 && hour < 13
              ? '中午好'
              : hour >= 13 && hour < 18
                ? '下午好'
                : '晚上好';
    return (
        <View class="flex-1 items-center justify-center">
            <Text
                role="header"
                class="text-[30px] font-bold text-foreground"
                style={{ letterSpacing: 1.2 }}
            >
                {words}
            </Text>
        </View>
    );
}
