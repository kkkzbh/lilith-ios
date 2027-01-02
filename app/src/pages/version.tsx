/** “通用”最下面的一栏：装着的是哪一版，有新版时在这里更新。 */
import { Text, View } from 'nsh';
import { Bubble } from '../ui/bubble';
import { Option } from '../ui/option';
import { cancel, later, restart, step, type Step, undecided, update, version } from '../update';

/** 装着的版本下面的一行小字；没有新版时不写。 */
function noteOf(now: Step | null): string | null {
    switch (now?.at) {
        case 'found':
            return now.own ? `新版本 ${now.version}` : `新版本 ${now.version}，需要手动安装`;
        case 'ready':
            return now.later
                ? `下次打开时换成 ${now.version}`
                : `${now.version} 已装好，重启后生效`;
        case 'failed':
            return `${now.version} ${now.reason}`;
        default:
            return null;
    }
}

export function Version() {
    const at = () => step()?.at;
    return (
        <Bubble tone="plain" class="min-h-[64px] flex-row items-center gap-3 px-4 py-3">
            <If when={at() === 'coming' || at() === 'installing'} else={<Installed />}>
                <Coming />
            </If>
            <If when={at() === 'found' && undecided()}>
                <Option flat tone="primary" label="更新" onPress={() => void update()} />
            </If>
            <If when={at() === 'failed'}>
                <Option flat tone="primary" label="重试" onPress={() => void update()} />
            </If>
            <If when={at() === 'coming'}>
                <Option flat label="取消" onPress={cancel} />
            </If>
            <If when={at() === 'ready' && undecided()}>
                <Option flat label="稍后重启" onPress={later} />
            </If>
            <If when={at() === 'ready'}>
                <Option
                    flat
                    tone={undecided() ? 'primary' : 'plain'}
                    label="立即重启"
                    onPress={() => void restart()}
                />
            </If>
        </Bubble>
    );
}

function Installed() {
    const tone = () => (step()?.at === 'failed' ? 'text-destructive' : 'text-secondary-foreground');
    return (
        <View class="min-w-0 flex-1">
            <Text class="text-[15px] leading-[22px] font-semibold text-foreground">{version}</Text>
            <If when={noteOf(step())}>
                {(note) => <Text class={`text-[13px] leading-[19px] ${tone()}`}>{note()}</Text>}
            </If>
        </View>
    );
}

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

/** 正在下载、安装。和平常的两行字一样高，换过来时卡片不跳。 */
function Coming() {
    const title = () => {
        const now = step();
        return now ? `正在${now.at === 'installing' ? '安装' : '下载'} ${now.version}` : '';
    };
    const passed = () => {
        const now = step();
        if (now?.at !== 'coming' || now.total === null) return null;
        return `${megabytes(now.received)} / ${megabytes(now.total)} MB`;
    };
    const part = () => {
        const now = step();
        if (now?.at === 'installing') return 1;
        return now?.at === 'coming' && now.total ? Math.min(1, now.received / now.total) : 0;
    };
    return (
        <View class="min-w-0 flex-1">
            <View class="flex-row items-baseline gap-3">
                <Text class="min-w-0 flex-1 text-[15px] leading-[22px] font-semibold text-foreground">
                    {title()}
                </Text>
                <If when={passed()}>
                    {(words) => (
                        <Text
                            class="text-[13px] leading-[19px] text-secondary-foreground"
                            style={{ fontVariant: ['tabular-nums'] }}
                        >
                            {words()}
                        </Text>
                    )}
                </If>
            </View>
            <View class="h-[19px] justify-center">
                <View class="h-[6px] overflow-hidden rounded-full bg-accent">
                    <View
                        class="h-full rounded-full bg-primary"
                        style={{ width: `${part() * 100}%` }}
                    />
                </View>
            </View>
        </View>
    );
}
