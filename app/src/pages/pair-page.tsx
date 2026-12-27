/** 还没连过 Bot 时的一页：电脑上填连接地址，手机上扫设置页上的二维码；都能粘贴。 */
import {
    Clipboard,
    effect,
    type InputRef,
    type JSX,
    nativeComponent,
    openUrl,
    platform,
    signal,
    Text,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import { account } from '../bot/account';
import { hostOf, readAddress } from '../bot/client';
import { complain, going, join, trouble } from '../bot/joining';
import { FIELD } from '../blocks/field';
import { Button } from '../ui/button';
import { Face } from '../ui/portrait';

const Scanner = nativeComponent<
    {},
    { code: { text: string }; failed: { denied: boolean; message: string } }
>('lilith.scanner', { props: [], events: ['code', 'failed'] });

export function PairPage() {
    return platform.desktop ? <Writing /> : <Scanning />;
}

/** 正在连哪里；连上了、对话还没画好时也算，这一页还盖在上面。 */
const joining = () => going() ?? account()?.base ?? null;

/** 照填的地址连；`text` 不是能连的地址时说明原因。 */
async function connect(text: string): Promise<void> {
    try {
        await join(readAddress(text));
    } catch (error) {
        complain({ text: (error as Error).message });
    }
}

/** 剪贴板里的地址；没有时说一声，返回 null。 */
async function pasted(): Promise<string | null> {
    const text = (await Clipboard.readText())?.trim();
    if (!text) complain({ text: '剪贴板里没有地址' });
    return text || null;
}

/** 电脑上：打字、粘贴都行，回车就连。 */
function Writing() {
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
        <View class="flex-1 items-center justify-center bg-background px-6">
            <View class="w-full max-w-[420px] items-center">
                <Face size={96} />
                <Text role="header" class="mt-5 text-[24px] font-bold text-foreground">
                    连接 Bot
                </Text>
                <Text class="mt-2 mb-6 text-center text-[15px] leading-6 text-secondary-foreground">
                    {
                        '打开 Bot 网页的设置，在“设备”里点“添加设备”，\n再点“在这台设备的客户端里打开”，或者把地址填到这里。'
                    }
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
                    class={`${FIELD} w-full rounded-[10px]`}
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
                        <Button label="连接" disabled={busy() || !words().trim()} onPress={go} />
                    </View>
                </View>
                <Progress />
            </View>
        </View>
    );
}

/** 手机上：扫码，或者粘贴地址。 */
function Scanning() {
    /** 相机用不了的原因。 */
    const blind = signal<string | null>(null);
    /** 试过的不再试：码只能用一次，相机却会一直认出同一个。 */
    let tried = '';
    const seen = async (text: string) => {
        if (joining() !== null || text === tried) return;
        tried = text;
        await connect(text);
    };
    const paste = async () => {
        const text = await pasted();
        if (text) await connect(text);
    };
    return (
        <View
            class="flex-1 bg-background px-6"
            style={{
                paddingTop: 'calc(env(safe-area-inset-top) + 32px)',
                paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)',
            }}
        >
            <Text role="header" class="text-[28px] font-bold text-foreground">
                连接 Bot
            </Text>
            <Text class="mt-2 text-[16px] leading-6 text-secondary-foreground">
                在电脑上打开 Bot 的网页，进入设置里的“设备”，点“添加设备”，然后扫描二维码。
            </Text>
            <View class="flex-1 items-center justify-center py-6">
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
                                    {blind()}
                                </Text>
                            </View>
                        }
                    >
                        <Scanner
                            onCode={({ text }) => void seen(text)}
                            onFailed={({ denied, message }) =>
                                blind.set(
                                    denied ? '在系统设置里允许使用相机，或者粘贴地址' : message,
                                )
                            }
                            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
                        />
                    </If>
                </View>
                <Progress />
            </View>
            <Button
                quiet
                label="粘贴连接地址"
                disabled={joining() !== null}
                onPress={() => void paste()}
            />
        </View>
    );
}

/** 正在连哪里，或者没连上的原因；一直占着这么高，出来时别的不动。 */
function Progress(): JSX.Element {
    return (
        <View class="min-h-[76px] items-center justify-center gap-1 pt-2">
            <If
                when={joining()}
                else={
                    <If when={trouble()}>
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
                                            onPress={() => void openUrl(page())}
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
