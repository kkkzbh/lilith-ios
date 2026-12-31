/**
 * 还没连过 Bot 时的几页：电脑上列出找到的服务端、填服务器地址，手机上先扫已经连着的设备上的二维码，也能改成前一种；
 * 申请了以后等着批准。
 */
import {
    cleanup,
    effect,
    Image,
    type InputRef,
    type JSX,
    platform,
    safeArea,
    Scroll,
    type Signal,
    signal,
    Text,
    untracked,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import { AppSettings } from 'nsh/mobile';
import type { Found } from 'lilith-native';
import { account } from '../bot/account';
import { type Address, hostOf, readAddress, routeOf } from '../bot/client';
import { dismissed } from '../bot/chat';
import { attached, draft } from '../bot/draft';
import {
    complain,
    giveUp,
    going,
    join,
    trouble,
    type Trouble,
    type Waiting,
    waiting,
} from '../bot/joining';
import { listen, nearby, refused } from '../bot/nearby';
import { FIELD } from '../blocks/field';
import { browse } from '../ui/browse';
import { Button } from '../ui/button';
import { headroom } from '../ui/top-row';
import { HOVER } from '../ui/hover';
import { Icon } from '../ui/icon';
import { Face } from '../ui/portrait';
import { Press } from '../ui/press';
import { Scanner } from '../ui/scanner';

const INSTALL = 'https://github.com/kkkzbh/bot#从零运行';

export function PairPage() {
    /** 手机上不扫码，改成填地址。 */
    const typing = signal(platform.desktop);
    /** 填着的地址；去等批准、去扫码，回来都还在。 */
    const words = signal('');
    return (
        <If
            when={waiting()}
            else={
                <If when={typing()} else={<Scanning onType={() => typing.set(true)} />}>
                    <Writing
                        words={words}
                        onScan={platform.desktop ? null : () => typing.set(false)}
                    />
                </If>
            }
        >
            {(asked) => <Approving asked={asked()} />}
        </If>
    );
}

/** 没到 Bot 那里的，隔多久再试（毫秒）。 */
const AGAIN_MS = 1_500;

/** 正在连哪里；连上了、对话还没画好时也算，这一页还盖在上面。 */
const joining = () => going() ?? account()?.base ?? null;

/** 照填的、扫到的连；`text` 不是能连的地址时说明原因。返回没连上的原因里，再试一次有没有用。 */
async function connect(text: string): Promise<boolean> {
    try {
        return (await join(readAddress(text)))?.again === true;
    } catch (error) {
        complain({ text: (error as Error).message });
        return false;
    }
}

/** 几页共用的样子：内容居中，字调大、窗口又矮时放不下，能翻；键盘开着时按钮照样一按就算。 */
export function Page(props: { title: string; children: JSX.Element }) {
    return (
        <View
            class="flex-1 bg-background"
            style={{
                paddingTop: headroom(),
                paddingBottom: 'env(keyboard-inset-height)',
            }}
        >
            <Scroll class="flex-1" keyboardShouldPersistTaps="handled">
                <View
                    class="mx-auto my-auto w-full max-w-[468px] items-center px-6 pt-4"
                    style={{ paddingBottom: Math.max(16, safeArea().bottom) }}
                >
                    {/* 网页里没有她的样子，连上以后才从服务端读 */}
                    <If when={platform.os !== 'web'}>
                        <View class="mb-5">
                            <Face size={96} />
                        </View>
                    </If>
                    <Text role="header" class="mb-6 text-[24px] font-bold text-foreground">
                        {props.title}
                    </Text>
                    {props.children}
                </View>
            </Scroll>
        </View>
    );
}

/** 挑找到的一个，或者填地址，回车就连。`onScan`：手机上回去扫码。 */
function Writing(props: { words: Signal<string>; onScan: (() => void) | null }) {
    const { words } = untracked(() => props);
    const busy = () => joining() !== null;
    const go = () => {
        if (words().trim()) void connect(words());
    };
    cleanup(untracked(listen));
    let field: InputRef | undefined;
    // 正在连时不占着光标，连上了这一页就没了；没连上再放回去，接着改
    effect(() => {
        if (busy()) field?.blur();
        else if (trouble()) field?.focus();
    });
    return (
        <Page title="连接 Lilith">
            <Around busy={busy()} />
            <Label>服务器地址</Label>
            <Input
                ref={(view: InputRef) => (field = view)}
                accessibilityLabel="服务器地址"
                placeholder="192.168.1.5:5145"
                value={words()}
                onChange={({ value }) => words.set(value)}
                onSubmit={go}
                autoFocus={platform.desktop}
                readonly={busy()}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                keyboardType="url"
                returnKeyType="go"
                class={`${FIELD} w-full`}
                style={{ height: 44, paddingVertical: 0 }}
            />
            <View class="mt-3 w-full">
                <If
                    when={going()}
                    else={<Button label="连接" disabled={busy() || !words().trim()} onPress={go} />}
                >
                    <Button quiet label="取消" onPress={giveUp} />
                </If>
            </View>
            <Progress />
            <View class="flex-row flex-wrap justify-center gap-3">
                <If when={props.onScan}>
                    {(scan) => <Button quiet label="扫描二维码" onPress={() => scan()()} />}
                </If>
                <Button quiet label="安装服务端" onPress={() => browse(INSTALL)} />
            </View>
        </Page>
    );
}

export const Label = (props: { children: string }) => (
    <Text class="mb-2 w-full text-[13px] leading-[20px] text-secondary-foreground">
        {props.children}
    </Text>
);

/** 不用填地址就找到的服务端，找到了才有这一段；系统不让听时说出来，不然填局域网的地址也连不上。 */
function Around(props: { busy: boolean }) {
    return (
        <>
            <If when={nearby().length > 0}>
                <Label>服务端</Label>
                <View class="mb-5 w-full overflow-hidden rounded-(--radius) border-[1.5px] border-line bg-card">
                    <Each of={nearby()} key={({ id }) => id}>
                        {(one, index) => (
                            <Server found={one()} lined={index() > 0} disabled={props.busy} />
                        )}
                    </Each>
                </View>
            </If>
            <If when={refused()}>
                <View class="mb-3 w-full flex-row flex-wrap items-center justify-between gap-x-3">
                    <Text class="text-[15px] leading-[22px] text-destructive">
                        没有允许使用本地网络
                    </Text>
                    <If when={AppSettings.available()}>
                        <Button
                            quiet
                            label="打开系统设置"
                            onPress={() => void AppSettings.open()}
                        />
                    </If>
                </View>
            </If>
        </>
    );
}

/** 找到的一个：她的名字，开在哪台电脑上，走哪条路。 */
function Server(props: { found: Found; lined: boolean; disabled: boolean }) {
    const where = () => {
        const { host, addresses } = props.found;
        return `${host} · ${addresses.some(isTailscale) ? 'Tailscale' : '局域网'}`;
    };
    const go = () => {
        try {
            void join(addressOf(props.found));
        } catch (error) {
            complain({ text: (error as Error).message });
        }
    };
    return (
        <Press
            inset
            accessibilityLabel={`连接 ${props.found.name}，${props.found.host}`}
            disabled={props.disabled}
            onPress={go}
            class={`min-h-[56px] flex-row items-center gap-3 px-[14px] py-2 active:bg-line/10 disabled:opacity-50 ${
                props.lined ? 'border-t-[1.5px] border-line' : ''
            } ${props.disabled ? '' : HOVER}`}
        >
            <View class="min-w-0 flex-1">
                <Text class="line-clamp-1 text-[16px] font-semibold text-foreground">
                    {props.found.name}
                </Text>
                <Text class="line-clamp-1 text-[13px] leading-[19px] text-secondary-foreground">
                    {where()}
                </Text>
            </View>
            <Icon name="chevron" size={14} class="tint-secondary-foreground" />
        </Press>
    );
}

const isTailscale = (base: string) => routeOf(base) === 'tailnet';

/** 广播谁都能发，里面的地址和对方填的一样要查。Tailscale 有加密，先走它。 */
function addressOf({ addresses }: Found): Address {
    const [first = '', ...others] = addresses.toSorted(
        (a, b) => Number(isTailscale(b)) - Number(isTailscale(a)),
    );
    return {
        ...readAddress(first),
        code: null,
        others: others.map((one) => readAddress(one).base),
    };
}

/** 手机上：扫已经连着的设备上的二维码。`onType`：改成填地址。 */
function Scanning(props: { onType: () => void }) {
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
    return (
        <Page title="连接 Lilith">
            <View
                class="w-full max-w-[340px] overflow-hidden rounded-(--radius) border-2 border-line bg-card"
                style={{ aspectRatio: 1 }}
            >
                <Scanner onCode={(text) => void seen(text)} />
            </View>
            <Progress />
            <If
                when={going()}
                else={
                    <Button
                        quiet
                        label="输入服务器地址"
                        disabled={joining() !== null}
                        onPress={props.onType}
                    />
                }
            >
                <Button quiet label="取消" onPress={giveUp} />
            </If>
        </Page>
    );
}

/** 等着在已经连着的设备上批准：填配对码，或者扫这张二维码。 */
export function Approving(props: { asked: Waiting }) {
    const digits = () => props.asked.code.replace(/^(\d{3})(\d{3})$/, '$1 $2');
    return (
        <Page title="等待批准">
            <Text class="text-[15px] leading-[22px] text-secondary-foreground">
                {hostOf(props.asked.base)}
            </Text>
            <Text class="mt-5 text-[13px] leading-[20px] text-secondary-foreground">配对码</Text>
            <Text
                accessibilityLabel={`配对码 ${[...props.asked.code].join(' ')}`}
                class="text-[40px] leading-[52px] font-bold tabular-nums text-foreground"
            >
                {digits()}
            </Text>
            <Image
                testID="approval"
                accessible={false}
                src={`data:image/svg+xml,${encodeURIComponent(props.asked.qr)}`}
                class="my-5 rounded-(--radius) bg-card"
                style={{ width: 200, height: 200, objectFit: 'contain' }}
            />
            <Button quiet label="取消" onPress={giveUp} />
        </Page>
    );
}

/** 不是对方自己来连的，是 Bot 那里断开了这台设备。 */
function parted(): Trouble | null {
    if (!dismissed()) return null;
    const unsaid = draft().trim() !== '' || attached().length > 0;
    return { text: `这台设备已被断开${unsaid ? '，未发送的内容已保留' : ''}` };
}

/** 正在连哪里，或者没连上的原因；一直占着这么高，出来时别的不动。 */
export function Progress(): JSX.Element {
    return (
        <View class="min-h-[60px] items-center justify-center py-2">
            <If
                when={joining()}
                else={
                    <If when={trouble() ?? parted()}>
                        {(problem) => (
                            <Text
                                accessibilityLiveRegion="polite"
                                class="text-center text-[15px] leading-[22px] text-destructive"
                            >
                                {problem().text}
                            </Text>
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
