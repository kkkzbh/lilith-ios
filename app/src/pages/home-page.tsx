/** 点头像看到的第一页：最上面一排图标，下面是她和主模型，再下面是 Bot 给的几张卡。 */
import { computed, platform, View, type ViewRef, windowSize } from 'nsh';
import type { AppBlock, AppModels, AppTile } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/blocks';
import { agent } from '../bot/chat';
import { openFind } from '../chat/find';
import {
    backToChat,
    fold,
    goBack,
    openScreen,
    type ScreenRoute,
    SETTINGS,
    split,
    topPage,
} from '../routes';
import { look } from '../place';
import { TopRow } from '../ui/top-row';
import { hint } from '../ui/hint';
import { Icon, type IconName } from '../ui/icon';
import { InkIcon } from '../ui/ink-icon';
import { inkNamed } from '../ui/ink-icons';
import { Press } from '../ui/press';
import { followFocus } from './frame';
import { glance, Head } from './head';
import { ModelMenu } from './model-menu';
import { NONE, opened, Reader } from './screen-page';
import type { Sheet } from './sheet';

const isBar = (block: AppBlock) => block.kind === 'tiles' && block.style === 'bar';
/** 主模型画在她的名字旁边。 */
const isMenu = (block: AppBlock): block is AppModels => block.kind === 'models';

export function homeSheet(route: ScreenRoute): Sheet {
    const { page, host, seen } = opened(route);
    const blocks = computed(() => page.blocks());
    const tiles = (): readonly AppTile[] => {
        const bar = blocks().find(isBar);
        return bar?.kind === 'tiles' ? bar.tiles : [];
    };
    const model = () => blocks().find(isMenu);
    const cards = computed(() => blocks().filter((block) => !isBar(block) && !isMenu(block)));
    return {
        title: () => '',
        back: () => agent()?.name,
        steps: () => NONE,
        bare: true,
        host,
        body: (
            <View
                class="flex-1"
                // 分成两栏时由整个窗口听着，鼠标在对话上她也跟着看
                onMouseMove={({ pagePosition: { x, y } }) => {
                    if (!split()) glance(x, y);
                }}
            >
                <Bar tiles={tiles()} host={host} top={topPage() === route} />
                <Reader
                    page={page}
                    blocks={cards}
                    host={host}
                    seen={seen}
                    top={
                        <Head
                            model={
                                <If when={model()}>
                                    {(block) => <ModelMenu block={block()} host={host} />}
                                </If>
                            }
                        />
                    }
                />
            </View>
        ),
    };
}

/** 最上面一排图标：收起，再是 Bot 给的几页。手机和平板上最右边多一个在对话里找，电脑上按 Ctrl+F。 */
function Bar(props: { tiles: readonly AppTile[]; host: BlockHost; top: boolean }) {
    const lead = followFocus(() => props.top);
    return (
        <TopRow>
            <Plain
                ref={lead}
                icon="fold"
                label={split() ? '收起' : '返回'}
                onPress={() => (split() ? fold() : goBack())}
            />
            <Each of={props.tiles} key={({ page }) => page}>
                {(tile) => <Entry tile={tile()} go={props.host.go} />}
            </Each>
            <If when={!platform.desktop}>
                <View class="flex-1" />
                <Plain
                    icon="search"
                    label="在对话里找"
                    onPress={() => {
                        backToChat();
                        openFind();
                    }}
                />
            </If>
        </TopRow>
    );
}

const BUTTON =
    'h-9 w-9 items-center justify-center rounded-[12px] transition-transform duration-150 hover:bg-card active:scale-[0.96] active:bg-card';

function Plain(props: {
    ref?: (view: ViewRef) => void;
    icon: IconName;
    label: string;
    onPress: () => void;
}) {
    return (
        <Press
            ref={props.ref}
            accessibilityLabel={props.label}
            tooltip={hint(() => props.label)}
            onPress={props.onPress}
            hitSlop={2}
            class={BUTTON}
        >
            <Icon name={props.icon} size={18} />
        </Press>
    );
}

function Entry(props: { tile: AppTile; go: BlockHost['go'] }) {
    let button!: ViewRef;
    const press = async () => {
        const { page } = props.tile;
        if (page !== SETTINGS || look() !== 'window') return props.go(page);
        const at = await button.measure();
        if (!at) return openScreen(page);
        const { width, height } = at.bounds.size;
        const { x, y } = at.pagePosition;
        openScreen(page, false, {
            origin: { right: windowSize().width - x - width / 2, top: y + height / 2 },
        });
    };
    return (
        <Press
            ref={(view: ViewRef) => (button = view)}
            accessibilityLabel={props.tile.title}
            tooltip={hint(() => props.tile.title)}
            onPress={() => void press()}
            hitSlop={2}
            class={BUTTON}
        >
            <If when={inkNamed(props.tile.icon)}>
                {(name) => <InkIcon name={name()} size={24} />}
            </If>
        </Press>
    );
}
