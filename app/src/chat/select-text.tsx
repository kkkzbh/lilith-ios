/** 手机上按住一条选“选取文字”：这一条单独摊开，用系统的把手挑其中一段。 */
import { Scroll, signal, Text, View, type ViewRef } from 'nsh';
import { Sheet } from 'nsh/base';
import type { AppItem } from '../../../src/host/app/contract';
import { isMarked, Markdown } from './markdown';

const open = signal(false);
/** 收起的路上还画着它。 */
const item = signal<AppItem | null>(null);

export function selectIn(next: AppItem): void {
    item.set(next);
    open.set(true);
}

export function SelectText() {
    let words: ViewRef | undefined;
    return (
        <Sheet
            open={open()}
            onOpenChange={({ open: next }) => open.set(next)}
            // 一打开就全选上，拖把手往回收
            onOpen={() => words?.selectAll()}
            accessibilityLabel="选取文字"
            detents={['medium', 'large']}
            closeOnSwipe
            grabber
            grabberClass="mt-2 h-[5px] w-9 self-center rounded-full bg-line/25"
            grabberAccessibilityLabel="调整高度"
            popupClass="border-t-2 border-line bg-card"
            backdropClass="bg-black/35"
        >
            <Scroll class="flex-1">
                <View
                    ref={words}
                    selectable
                    class="px-5 pt-4"
                    style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
                >
                    <If when={item()}>
                        {(one) =>
                            isMarked(one()) ? (
                                <Markdown text={one().text} marks={null} />
                            ) : (
                                <Text class="text-[16px] leading-[25px] text-foreground">
                                    {one().text}
                                </Text>
                            )
                        }
                    </If>
                </View>
            </Scroll>
        </Sheet>
    );
}
