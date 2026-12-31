/**
 * 接管窗口：Bot 浏览器里一个标签页的实时画面，点击、拖动、滚动和打字都送回去。用在要对方亲自做的步骤上，例如登录时的
 * 滑块。要用输入法的字在下面的框里打好再送。
 */
import {
    batch,
    cleanup,
    type GestureResponderEvent,
    Image,
    type KeyEvent,
    keyboardFrame,
    platform,
    safeArea,
    signal,
    type Size,
    Text,
    untracked,
    View,
    type ViewRef,
    type WheelEvent,
} from 'nsh';
import { Input, NavPage } from 'nsh/base';
import type { TakeoverPage as Tab } from '../../../src/host/view/takeover';
import type { BlockHost } from '../blocks/desk';
import { FIELD } from '../blocks/field';
import { connected } from '../bot/chat';
import { reasonOf } from '../bot/client';
import { pagesOf, pictureIn, watch, type Watching } from '../bot/takeover';
import { goBack, type TakeoverRoute } from '../routes';
import { IconButton } from '../ui/button';
import { OptionFace, pressable } from '../ui/option';
import { PUSH } from '../ui/motion';
import { MenuButton } from '../ui/press';
import { roomy } from '../ui/roomy';
import { NOTCH } from '../ui/wheel';
import { Bar, EITHER_WAY, Step, SYSTEM_HEADER } from './frame';
import { Unready } from './unready';

/** 按键名转发的，和它们在快捷键里的写法；其余打得出字的按文字送。Esc 留给返回。 */
const KEYS = {
    Enter: 'enter',
    Backspace: 'backspace',
    Tab: 'tab',
    Delete: 'delete',
    ArrowLeft: 'left',
    ArrowUp: 'up',
    ArrowRight: 'right',
    ArrowDown: 'down',
    Home: 'home',
    End: 'end',
} as const;

const TITLE = '接管窗口';

export function TakeoverPage(props: Omit<TakeoverRoute, 'page'>) {
    const tabs = signal<readonly Tab[]>([]);
    const tab = signal<string | null>(null);
    const watching = signal<Watching | null>(null);
    const look = (id: string | null) =>
        batch(() => {
            untracked(watching)?.stop();
            tab.set(id);
            watching.set(id === null ? null : watch(connected(), id));
        });
    cleanup(() => untracked(watching)?.stop());
    /** 一个标签页也没找到的原因。 */
    const missing = signal<string | null>(null);
    const find = () => {
        missing.set(null);
        pagesOf(
            connected(),
            untracked(() => props.ask),
        ).then(
            (found) =>
                batch(() => {
                    tabs.set(found);
                    look(found[0]?.id ?? null);
                    if (found.length === 0) missing.set('Lilith 的浏览器没有打开的标签页');
                }),
            (error) => missing.set(reasonOf(error)),
        );
    };
    find();
    const frame = () => watching()?.frame() ?? null;
    const problem = () => missing() ?? watching()?.problem() ?? null;

    /** 操作完了：交给任务，做成了就回到对话。 */
    const host: BlockHost = {
        ...untracked(() => props.host),
        async act(act, values) {
            const done = await props.host.act(act, values);
            if (done) goBack();
            return done;
        },
    };
    const done = () => <Step step={{ label: '我操作完了', act: props.done }} host={host} />;
    return (
        <NavPage
            ios={EITHER_WAY}
            animation={PUSH}
            title={TITLE}
            headerRight={SYSTEM_HEADER ? done() : undefined}
            header={SYSTEM_HEADER ? undefined : <Bar title={TITLE}>{done()}</Bar>}
        >
            <View
                class="flex-1 gap-2 bg-background px-3 pt-1"
                style={{
                    paddingBottom: 10 + (keyboardFrame().height > 0 ? 0 : safeArea().bottom),
                    marginBottom: 'env(keyboard-inset-height)',
                }}
            >
                <If when={tabs().length > 1}>
                    <Tabs tabs={tabs()} tab={tab()} onPick={look} />
                </If>
                <If when={frame()} else={<Unready problem={problem()} onRetry={find} />}>
                    <Screen watching={() => watching()!} />
                    <If when={problem()}>
                        {(why) => (
                            <Text class="text-[13px] leading-[20px] text-destructive">{why()}</Text>
                        )}
                    </If>
                    <Words onSend={(text) => watching()?.hand.send({ type: 'text', text })} />
                </If>
            </View>
        </NavPage>
    );
}

/** 开着好几个标签页时，看哪一个。 */
function Tabs(props: { tabs: readonly Tab[]; tab: string | null; onPick: (id: string) => void }) {
    const nameOf = ({ title, url }: Tab) => title || url;
    const now = () => props.tabs.find(({ id }) => id === props.tab);
    return (
        <View class="flex-row">
            <MenuButton
                accessibilityLabel="标签页"
                items={props.tabs.map((one) => ({
                    id: one.id,
                    label: nameOf(one),
                    checked: one.id === props.tab,
                }))}
                onSelect={({ id }) => props.onPick(id)}
                class={`shrink ${pressable(true)}`}
            >
                <OptionFace flat label={now() ? nameOf(now()!) : '标签页'} after="unfold" />
            </MenuButton>
        </View>
    );
}

/** 画面，整个放进留给它的地方，四角和别的画面一样圆。 */
function Screen(props: { watching: () => Watching }) {
    const { watching } = props;
    const room = signal<Size | null>(null);
    const frame = () => watching().frame()!;
    const shown = (): Size => {
        const { width, height } = frame().now;
        const { width: across, height: down } = room() ?? { width: 0, height: 0 };
        const scale = Math.min(across / width, down / height);
        return { width: width * scale, height: height * scale };
    };
    /** 画面上的一处在页面的哪里。 */
    const at = ({ x, y }: { x: number; y: number }) => {
        const { width, height } = frame().now;
        const scale = width / shown().width;
        return { x: Math.min(width, x * scale), y: Math.min(height, y * scale) };
    };
    let surface: ViewRef | undefined;
    const each =
        (what: 'down' | 'move' | 'up' | 'cancel') =>
        ({ changedTouches }: GestureResponderEvent) => {
            const { hand } = watching();
            if (what === 'down' && platform.desktop) surface?.focus();
            for (const { identifier, pointerType, locationX: x, locationY: y } of changedTouches) {
                const id = Number(identifier);
                if (what === 'cancel') hand.cancel(id);
                else if (what === 'down') hand.down(id, at({ x, y }), pointerType === 'touch');
                else hand[what](id, at({ x, y }));
            }
        };
    const wheel = ({ position, delta, deltaMode }: WheelEvent) => {
        const unit = deltaMode === 'lines' ? NOTCH : 1;
        watching().hand.send({
            type: 'wheel',
            ...at(position),
            dx: delta.x * unit,
            dy: delta.y * unit,
        });
    };
    const press = ({ key, modifiers, isComposing }: KeyEvent) => {
        const { control, alt, platform: system } = modifiers;
        if (isComposing || control || alt || system) return;
        const { hand } = watching();
        if (key in KEYS) hand.send({ type: 'key', key });
        else if ([...key].length === 1) hand.send({ type: 'text', text: key });
    };
    return (
        <View class="flex-1 items-center" onLayout={({ bounds: { size } }) => room.set(size)}>
            <If when={room()}>
                <View
                    ref={surface}
                    testID="takeover"
                    focusable
                    accessibilityLabel="Lilith 的浏览器"
                    captureKeys={[...Object.values(KEYS), 'space']}
                    onKeyDown={press}
                    onWheel={wheel}
                    // 别的手势不来抢，例如从左边滑回上一页
                    onStartShouldSetResponder={() => true}
                    onResponderGrant={() => true}
                    onResponderTerminationRequest={() => false}
                    onTouchStart={each('down')}
                    onTouchMove={each('move')}
                    onTouchEnd={each('up')}
                    onTouchCancel={each('cancel')}
                    class="overflow-hidden rounded-[10px] border-[1.5px] border-input focus-visible:outline-2 focus-visible:outline-ring"
                    style={{ ...shown(), cursor: 'crosshair' }}
                >
                    <Image
                        src={pictureIn(frame().now)}
                        // 新的一帧解好以前还是上一帧，不会闪
                        placeholder={pictureIn(frame().last)}
                        accessible={false}
                        fadeDuration={0}
                        style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
                    />
                </View>
            </If>
        </View>
    );
}

/** 要送过去的一段字，中文和粘贴的都从这里走。 */
function Words(props: { onSend: (text: string) => void }) {
    const words = signal('');
    const send = () => {
        if (!words()) return;
        props.onSend(words());
        words.set('');
    };
    return (
        <View class="w-full max-w-[640px] flex-row items-center gap-2 self-center">
            <Input
                accessibilityLabel="要输入的文字"
                value={words()}
                onChange={({ value }) => words.set(value)}
                placeholder="要输入的文字"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="send"
                onSubmit={send}
                class={`flex-1 ${FIELD}`}
                style={{ height: roomy(40), paddingVertical: 0 }}
            />
            <IconButton icon="arrowUp" label="送过去" solid disabled={!words()} onPress={send} />
        </View>
    );
}
