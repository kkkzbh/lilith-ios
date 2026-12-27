/** 点头像看到的第一页：最上面是她，下面每种内容一格，由 Bot 给。 */
import { View } from 'nsh';
import { agent } from '../bot/chat';
import { type ScreenRoute, split } from '../routes';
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
        host,
        body: (
            <View
                class="flex-1"
                // 分成两栏时由整个窗口听着，鼠标在对话上她也跟着看
                onMouseMove={({ pagePosition: { x, y } }) => {
                    if (!split()) glance(x, y);
                }}
            >
                <Reader page={page} host={host} seen={seen} top={<Splash />} under={SLOPE} />
            </View>
        ),
    };
}
