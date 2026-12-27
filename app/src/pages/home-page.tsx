/** 点头像看到的第一页：最上面是她，下面每种内容一格，由 Bot 给。 */
import { platform, View } from 'nsh';
import { agent } from '../bot/chat';
import { newer, update } from '../bot/update';
import { openFind } from '../chat/find';
import { backToChat, type ScreenRoute, split } from '../routes';
import { IconButton } from '../ui/button';
import { NONE, opened, Reader } from './screen-page';
import type { Sheet } from './sheet';
import { glance, SLOPE, Splash } from './splash';

export function homeSheet(route: ScreenRoute): Sheet {
    const { page, host, seen } = opened(route);
    return {
        // 名字写在她那一格里，标题栏上不重复
        title: () => '',
        back: () => agent()?.name,
        steps: () => page.screen()?.steps ?? NONE,
        // 电脑上按 Ctrl+F
        tool: platform.desktop ? undefined : () => <Seek />,
        host,
        body: (
            <View
                class="flex-1"
                // 分成两栏时由整个窗口听着，鼠标在对话上她也跟着看
                onMouseMove={({ pagePosition: { x, y } }) => {
                    if (!split()) glance(x, y);
                }}
            >
                <Reader
                    page={page}
                    host={host}
                    seen={seen}
                    top={<Splash />}
                    under={SLOPE}
                    note={
                        newer() === null
                            ? null
                            : {
                                  text: `有新版本 ${newer()}`,
                                  label: '更新',
                                  onPress: () => void update(),
                              }
                    }
                />
            </View>
        ),
    };
}

/** 回到对话里找一段字。 */
function Seek() {
    return (
        <IconButton
            icon="search"
            label="在对话里找"
            onPress={() => {
                backToChat();
                openFind();
            }}
        />
    );
}
