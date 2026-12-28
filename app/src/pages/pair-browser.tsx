/**
 * 这个浏览器还没连上，或者被断开以后看到的一页。照打开的链接和服务端说的，是这几种里的一种：
 *
 * - 还没有人设置过：定下密码，成为第一台；有的来路要用设置链接，见服务端的 `devices/claimant.ts`。
 * - 输入密码，或者申请，显示配对码等已经连着的设备批准。没设过密码时只有后一种。
 * - 扫了添加设备的二维码：地址里带着一次性的码。码只能用一次，手机上也许要用装好的 App 打开，所以先问，不急着用掉它。
 * - 扫了等着批准的新设备上的二维码：这个浏览器没有权限批准，只能去 App 里批准。
 */
import { cleanup, computed, type Signal, signal, Text, untracked, UrlScheme, View } from 'nsh';
import { Input } from 'nsh/base';
import type { AppEntry } from '../../../src/host/app/contract';
import { suggestName } from '../bot/browser-name';
import { FIELD } from '../blocks/field';
import { entryOf, reasonOf } from '../bot/client';
import { complain, going, join, joinWith, waiting } from '../bot/joining';
import { openInApp, visit, type Visit } from '../bot/visit';
import { Button } from '../ui/button';
import { Approving, Label, Page, Progress } from './pair-page';

/** 名字最长多少个字，和服务端收的一样。 */
const LONGEST = 40;
/** 密码最长多少个字，和服务端收的一样；最短的由服务端说。 */
const LONGEST_PASSWORD = 200;

/** 这一页是哪一种，见文件开头。 */
type Way = 'approve' | 'code' | 'setup' | 'locked' | 'login' | 'apply';
const TITLES: Readonly<Record<Way, string>> = {
    approve: '批准新设备',
    code: '连接 Lilith',
    setup: '设置 Lilith',
    locked: '设置 Lilith',
    login: '登录 Lilith',
    apply: '连接 Lilith',
};

export function PairBrowserPage() {
    const here = signal<Visit | null>(null);
    const entry = signal<AppEntry | null>(null);
    const problem = signal<string | null>(null);
    const look = async () => {
        problem.set(null);
        const now = await visit();
        here.set(now);
        try {
            entry.set(await entryOf(now.origin));
        } catch (error) {
            problem.set(reasonOf(error));
        }
    };
    void look();
    // 开着这一页时又贴了一个新的链接
    cleanup(UrlScheme.on('change', () => void look()));
    const way = computed((): Way | null => {
        const [now, ways] = [here(), entry()];
        if (now?.code && now.page === 'approve') return 'approve';
        if (now?.code && now.page === 'pair') return 'code';
        if (!now || !ways) return null;
        const invited = now.page === 'setup' && now.code !== null;
        if (ways.setup) return ways.setup === 'open' || invited ? 'setup' : 'locked';
        return ways.password ? 'login' : 'apply';
    });
    return (
        <If
            when={waiting()}
            else={
                <If
                    when={way()}
                    else={
                        <If when={problem()}>
                            {(text) => <Unanswered text={text()} onAgain={() => void look()} />}
                        </If>
                    }
                >
                    {(one) => (
                        <Page title={TITLES[one()]}>
                            <Doing way={one()} visit={here()!} onRefused={() => void look()} />
                        </Page>
                    )}
                </If>
            }
        >
            {(asked) => <Approving asked={asked()} />}
        </If>
    );
}

/** 没问到能怎么进去。 */
function Unanswered(props: { text: string; onAgain: () => void }) {
    return (
        <Page title="连接 Lilith">
            <Text class="mb-4 text-center text-[15px] leading-[22px] text-destructive">
                {props.text}
            </Text>
            <Button label="重试" onPress={props.onAgain} />
        </Page>
    );
}

function Doing(props: { way: Way; visit: Visit; onRefused: () => void }) {
    return (
        <If when={props.way !== 'locked'} else={<Locked />}>
            <View class="w-full">
                <If when={props.way === 'approve'}>
                    <Button
                        label="打开 Lilith"
                        onPress={() => void openInApp(`lilith://approve?code=${props.visit.code}`)}
                    />
                </If>
                <If when={props.way === 'code'}>
                    <View class="mb-5">
                        <Button
                            label="打开 Lilith"
                            onPress={() => void openInApp(pairing(props.visit))}
                        />
                    </View>
                </If>
                <If when={props.way !== 'approve'}>
                    <Form way={props.way} visit={props.visit} onRefused={props.onRefused} />
                </If>
            </View>
        </If>
    );
}

/** 装着的 App 从这个链接接着连。 */
const pairing = ({ origin, code }: Visit) =>
    `lilith://pair?to=${encodeURIComponent(`${origin}/agent/pair#${code}`)}`;

/** 要用设置链接：它只在 Lilith 所在的电脑上看得到。 */
const Locked = () => (
    <View class="w-full gap-3">
        <Text class="text-[15px] leading-[22px] text-foreground">
            请用设置链接打开。在 Lilith 所在的电脑上运行下面的命令查看：
        </Text>
        <View selectable class="border-[1.5px] border-line bg-card px-3 py-2">
            <Text class="font-mono text-[14px] text-foreground">lilith link</Text>
        </View>
    </View>
);

const GO = { code: '在浏览器中连接', setup: '完成设置', login: '登录', apply: '连接' };

function Form(props: { way: Way; visit: Visit; onRefused: () => void }) {
    const name = signal(suggestName(untracked(() => props.visit.agent)));
    const [password, again] = [signal(''), signal('')];
    const busy = () => going() !== null;
    const secret = () => props.way === 'setup' || props.way === 'login';
    const ready = () => !busy() && name().trim() !== '' && (!secret() || password() !== '');
    const mine = () => name().trim();
    const ask = (code: string | null) =>
        join({ base: props.visit.origin, code, others: [] }, mine());
    const go = async () => {
        if (!ready()) return;
        const { origin, code } = props.visit;
        if (props.way === 'code') return ask(code);
        if (props.way === 'apply') return ask(null);
        if (props.way === 'login') return joinWith(origin, mine(), { password: password() });
        if (password() !== again()) return complain({ text: '两次输入的密码不一样' });
        // 没成也许是别人先设置好了
        if (await joinWith(origin, mine(), { password: password(), setup: code })) {
            props.onRefused();
        }
    };
    return (
        <View class="w-full">
            <Field label="设备名称" value={name} busy={busy()} max={LONGEST} onSubmit={go} />
            <If when={secret()}>
                <Field
                    label="密码"
                    value={password}
                    busy={busy()}
                    max={LONGEST_PASSWORD}
                    masked={props.way === 'setup' ? 'new-password' : 'current-password'}
                    onSubmit={go}
                />
            </If>
            <If when={props.way === 'setup'}>
                <Field
                    label="确认密码"
                    value={again}
                    busy={busy()}
                    max={LONGEST_PASSWORD}
                    masked="new-password"
                    onSubmit={go}
                />
            </If>
            <Button
                label={GO[props.way as keyof typeof GO]}
                disabled={!ready()}
                onPress={() => void go()}
            />
            <Progress />
            <If when={props.way === 'login'}>
                <Button
                    quiet
                    label="用其他设备批准"
                    disabled={busy() || mine() === ''}
                    onPress={() => void ask(null)}
                />
            </If>
        </View>
    );
}

/** 一格要填的；`masked` 是密码，写着给密码管理器看的是哪一种。 */
function Field(props: {
    label: string;
    value: Signal<string>;
    busy: boolean;
    max: number;
    masked?: 'new-password' | 'current-password';
    onSubmit: () => unknown;
}) {
    const { value } = untracked(() => props);
    return (
        <View class="mb-4 w-full">
            <Label>{props.label}</Label>
            <Input
                accessibilityLabel={props.label}
                value={value()}
                onChange={(event) => value.set(event.value)}
                onSubmit={() => void props.onSubmit()}
                maxLength={props.max}
                readonly={props.busy}
                masked={props.masked !== undefined}
                autoComplete={props.masked ?? 'off'}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                class={`${FIELD} w-full`}
                style={{ height: 44, paddingVertical: 0 }}
            />
        </View>
    );
}
