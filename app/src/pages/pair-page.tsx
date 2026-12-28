/** 还没连过 Bot 时的一页：电脑上填连接地址，手机上扫设置页上的二维码；都能粘贴。 */
import {
    Clipboard,
    effect,
    type InputRef,
    type JSX,
    nativeComponent,
    platform,
    Scroll,
    signal,
    Text,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import { AppSettings } from 'nsh/mobile';
import { account } from '../bot/account';
import { hostOf, readAddress } from '../bot/client';
import { dismissed } from '../bot/chat';
import { attached, draft } from '../bot/draft';
import { complain, giveUp, going, join, trouble, type Trouble } from '../bot/joining';
import { FIELD } from '../blocks/field';
import { browse } from '../ui/browse';
import { Button } from '../ui/button';
import { Face } from '../ui/portrait';

const Scanner = nativeComponent<
    {},
    { code: { text: string }; failed: { denied: boolean; message: string } }
>('lilith.scanner', { props: [], events: ['code', 'failed'] });

export function PairPage() {
    /** 手机上不扫码，改成打字。 */
    const typing = signal(platform.desktop);
    return (
        <If when={typing()} else={<Scanning onType={() => typing.set(true)} />}>
            <Writing onScan={platform.desktop ? null : () => typing.set(false)} />
        </If>
    );
}

/** 没到 Bot 那里的，隔多久再试（毫秒）。 */
const AGAIN_MS = 1_500;

/** 正在连哪里；连上了、对话还没画好时也算，这一页还盖在上面。 */
const joining = () => going() ?? account()?.base ?? null;

/** 照填的地址连；`text` 不是能连的地址时说明原因。返回没连上的原因里，再试一次有没有用。 */
async function connect(text: string): Promise<boolean> {
    try {
        return (await join(readAddress(text)))?.again === true;
    } catch (error) {
        complain({ text: (error as Error).message });
        return false;
    }
}

/** 剪贴板里的地址；没有时说一声，返回 null。 */
async function pasted(): Promise<string | null> {
    let text;
    try {
        text = (await Clipboard.readText())?.trim();
    } catch (error) {
        // iPhone 上每次都要对方点允许
        console.warn(`没读到剪贴板：${String(error)}`);
        complain({ text: '没有允许粘贴' });
        return null;
    }
    if (!text) complain({ text: '剪贴板里没有地址' });
    return text || null;
}

/** 打字、粘贴都行，回车就连。`onScan`：手机上回去扫码。 */
function Writing(props: { onScan: (() => void) | null }) {
    const words = signal('');
    const busy = () => joining() !== null;
    const paste = async () => {
        const text = await pasted();
        if (!text) return;
        words.set(text);
        await connect(text);
    };
    const go = () => {
        if (words().trim()) void connect(words());
    };
    let field: InputRef | undefined;
    // 正在连时不占着光标，连上了这一页就没了；没连上再放回去，接着改
    effect(() => {
        if (busy()) field?.blur();
        else if (trouble()) field?.focus();
    });
    return (
        <View
            class="flex-1 bg-background"
            style={{
                paddingTop: 'env(safe-area-inset-top)',
                paddingBottom: 'env(keyboard-inset-height)',
            }}
        >
            {/* 字调大、窗口又矮时放不下，能翻；键盘开着时按钮照样一按就算 */}
            <Scroll class="flex-1" keyboardShouldPersistTaps="handled">
                <View class="mx-auto my-auto w-full max-w-[468px] items-center px-6 py-4">
                    <Face size={96} />
                    <Text role="header" class="mt-5 text-[24px] font-bold text-foreground">
                        连接 Lilith
                    </Text>
                    <Text class="mt-2 mb-6 text-center text-[15px] leading-6 text-secondary-foreground">
                        {props.onScan
                            ? '在电脑上打开 Lilith 网页的设置，在“设备”里点“添加设备”，把地址填到这里。'
                            : '打开 Lilith 网页的设置，在“设备”里点“添加设备”，\n再点“在这台设备的客户端里打开”，或者把地址填到这里。'}
                    </Text>
                    <Input
                        ref={(view: InputRef) => (field = view)}
                        accessibilityLabel="连接地址"
                        placeholder="https://"
                        value={words()}
                        onChange={({ value }) => words.set(value)}
                        onSubmit={go}
                        autoFocus
                        readonly={busy()}
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="off"
                        returnKeyType="go"
                        class={`${FIELD} w-full`}
                        style={{ height: 44, paddingVertical: 0 }}
                    />
                    <View class="mt-3 w-full flex-row gap-3">
                        <View class="flex-1">
                            <Button
                                quiet
                                label="粘贴连接地址"
                                disabled={busy()}
                                onPress={() => void paste()}
                            />
                        </View>
                        <View class="flex-1">
                            <If
                                when={going()}
                                else={
                                    <Button
                                        label="连接"
                                        disabled={busy() || !words().trim()}
                                        onPress={go}
                                    />
                                }
                            >
                                <Button quiet label="取消" onPress={giveUp} />
                            </If>
                        </View>
                    </View>
                    <Progress />
                    <If when={props.onScan}>
                        {(scan) => <Button quiet label="扫描二维码" onPress={() => scan()()} />}
                    </If>
                </View>
            </Scroll>
        </View>
    );
}

/** 手机上：扫码，或者粘贴地址。`onType`：改成打字。 */
function Scanning(props: { onType: () => void }) {
    /** 相机用不了的原因。 */
    const blind = signal<{ readonly text: string; readonly denied: boolean } | null>(null);
    /** 试过的不再试：码只能用一次，相机却会一直认出同一个。没到 Bot 那里的、从镜头前移开过再对准的，再试。 */
    let tried = '';
    /** 最近一次认出码的时刻。 */
    let sight = -AGAIN_MS;
    const seen = async (text: string) => {
        const now = performance.now();
        if (now - sight >= AGAIN_MS) tried = '';
        sight = now;
        if (joining() !== null || text === tried) return;
        tried = text;
        if (!(await connect(text))) return;
        setTimeout(() => (tried = ''), AGAIN_MS);
    };
    const paste = async () => {
        const text = await pasted();
        if (text) await connect(text);
    };
    return (
        <View
            class="flex-1 bg-background"
            style={{
                paddingTop: 'env(safe-area-inset-top)',
                paddingBottom: 'env(safe-area-inset-bottom)',
            }}
        >
            {/* 字调得很大时放不下，能翻 */}
            <Scroll class="flex-1" contentClass="grow px-6 pt-8 pb-4">
                <Text role="header" class="text-[28px] font-bold text-foreground">
                    连接 Lilith
                </Text>
                <Text class="mt-2 text-[16px] leading-6 text-secondary-foreground">
                    在电脑上打开 Lilith 的网页，进入设置里的“设备”，点“添加设备”，然后扫描二维码。
                </Text>
                <View class="grow items-center justify-center py-6">
                    <View
                        class="w-full max-w-[340px] items-center justify-center overflow-hidden rounded-(--radius) border-2 border-line bg-card"
                        style={{ aspectRatio: 1 }}
                    >
                        <If
                            when={blind() === null}
                            else={
                                <View class="items-center gap-3 px-6">
                                    <Face size={88} />
                                    <Text class="text-center text-[15px] text-muted-foreground">
                                        {blind()?.text}
                                    </Text>
                                    <If when={blind()?.denied && AppSettings.available()}>
                                        <Button
                                            quiet
                                            label="打开系统设置"
                                            onPress={() => void AppSettings.open()}
                                        />
                                    </If>
                                </View>
                            }
                        >
                            <Scanner
                                onCode={({ text }) => void seen(text)}
                                onFailed={({ denied, message }) =>
                                    blind.set({
                                        denied,
                                        text: denied ? '没有允许使用相机' : message,
                                    })
                                }
                                style={{
                                    position: 'absolute',
                                    top: 0,
                                    right: 0,
                                    bottom: 0,
                                    left: 0,
                                }}
                            />
                        </If>
                    </View>
                    <Progress />
                </View>
                <View class="flex-row gap-3">
                    <View class="flex-1">
                        <Button
                            quiet
                            label="粘贴连接地址"
                            disabled={joining() !== null}
                            onPress={() => void paste()}
                        />
                    </View>
                    <View class="flex-1">
                        <If
                            when={going()}
                            else={
                                <Button
                                    quiet
                                    label="输入地址"
                                    disabled={joining() !== null}
                                    onPress={props.onType}
                                />
                            }
                        >
                            <Button quiet label="取消" onPress={giveUp} />
                        </If>
                    </View>
                </View>
            </Scroll>
        </View>
    );
}

/** 不是对方自己来连的，是 Bot 那里断开了这台设备。 */
function parted(): Trouble | null {
    if (!dismissed()) return null;
    const unsaid = draft().trim() !== '' || attached().length > 0;
    return {
        text: `Lilith 那里断开了这台设备${unsaid ? '，没发出去的在输入框里留着' : ''}`,
    };
}

/** 正在连哪里，或者没连上的原因；一直占着这么高，出来时别的不动。 */
function Progress(): JSX.Element {
    return (
        <View class="min-h-[76px] items-center justify-center gap-1 pt-2">
            <If
                when={joining()}
                else={
                    <If when={trouble() ?? parted()}>
                        {(problem) => (
                            <>
                                <Text
                                    accessibilityLiveRegion="polite"
                                    class="text-center text-[15px] leading-[22px] text-destructive"
                                >
                                    {problem().text}
                                </Text>
                                <If when={problem().page}>
                                    {(page) => (
                                        <Button
                                            quiet
                                            label="打开这个网页"
                                            onPress={() => browse(page())}
                                        />
                                    )}
                                </If>
                            </>
                        )}
                    </If>
                }
            >
                {(base) => (
                    <Text
                        accessibilityLiveRegion="polite"
                        class="text-center text-[15px] text-muted-foreground"
                    >
                        {`正在连接 ${hostOf(base())}…`}
                    </Text>
                )}
            </If>
        </View>
    );
}
