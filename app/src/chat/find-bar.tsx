/** 按 Ctrl+F、手机上点首页的放大镜出来的一条：写要找的字，看找到第几处，上一处下一处，Esc 收起。 */
import {
    effect,
    type InputRef,
    keymap,
    platform,
    safeArea,
    signal,
    Text,
    untracked,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import { link } from '../bot/chat';
import { write } from '../figure/beside';
import { room } from '../place';
import { IconButton } from '../ui/button';
import { roomy } from '../ui/roomy';
import { dockRoom } from './dock';
import {
    askAgain,
    called,
    closeFind,
    look,
    place,
    searching,
    seek,
    sought,
    total,
    unasked,
} from './find';

/** 比这窄时会压着头像，挪到它下面。 */
const BESIDE_DOCK = 860;

/** `onClose`：收起以后光标回到输入框。 */
export function FindBar(props: { onClose: () => void }) {
    let field: InputRef | undefined;
    // 开着时再按 Ctrl+F，光标也回到这里，原来的字选上，接着打就换掉
    effect(() => {
        called();
        field?.focus();
        field?.setSelection(0, untracked(sought).length);
    });
    const close = () => {
        closeFind();
        props.onClose();
    };
    // 光标在哪里都收得起来
    keymap.bind({ escape: close }, { when: 'always' });
    const focused = signal(false);
    // 从最近的一处往回找，所以回车是上一处
    effect(() => {
        if (!focused()) return;
        const [back, forth] = [() => look(-1), () => look(1)];
        keymap.bind(
            { enter: back, up: back, 'shift+enter': forth, down: forth },
            { when: 'always', repeat: true },
        );
    });
    const count = () => {
        if (sought().trim() === '') return '';
        if (total() > 0) return `${place()} / ${total()}${unasked() ? '+' : ''}`;
        if (searching()) return '在找…';
        return unasked() ? '更早的消息读取失败' : '无结果';
    };
    // 断线时没问成的，连上了自己再问
    effect(() => {
        if (link() === 'online' && unasked()) untracked(askAgain);
    });
    return (
        <View
            testID="find"
            // 点这里的按钮时光标留在要找的字上
            focusable={false}
            class="absolute right-4 z-30 w-[320px] flex-row items-center rounded-[16px] border-[1.5px] border-line bg-card pr-1 pl-4"
            style={{
                height: roomy(42),
                top: safeArea().top + (room().width < BESIDE_DOCK ? dockRoom() - 12 : 14),
            }}
        >
            <Input
                ref={(view: InputRef) => (field = view)}
                value={sought()}
                onChange={({ value }) => seek(value)}
                onTouchStart={write}
                onFocus={() => focused.set(true)}
                onBlur={() => focused.set(false)}
                returnKeyType="search"
                submitBehavior="submit"
                onSubmit={() => !platform.desktop && look(-1)}
                accessibilityLabel="在对话里找"
                placeholder="在对话里找"
                class="min-w-0 flex-1 text-[14px] text-foreground placeholder:text-muted-foreground"
            />
            <Text class="px-2 text-[12px] text-muted-foreground tabular-nums">{count()}</Text>
            <IconButton
                icon="up"
                label="上一处"
                disabled={total() === 0}
                onPress={() => look(-1)}
            />
            <IconButton
                icon="down"
                label="下一处"
                disabled={total() === 0}
                onPress={() => look(1)}
            />
            <IconButton icon="close" label="收起" onPress={close} />
        </View>
    );
}
