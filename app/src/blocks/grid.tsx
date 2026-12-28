/** 排成一格格的小图：表情包一张一格，群一个头像一格、下面写着名字。跟着整页滚，只画露出来的几排。 */
import { Image, List, platform, signal, Text, View } from 'nsh';
import type { AppRow } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { picture } from '../bot/downloads';
import { type Action, Actions } from '../ui/actions';
import { hint } from '../ui/hint';
import { Icon } from '../ui/icon';
import { Failure } from './failure';
import type { Place } from './place';
import { noteOf, spotOf, Tap } from './tap';
import { WORDS } from './tones';

/** 一格至少多宽、左右和上下各空多少；和网页一样，剩下的宽度平分。 */
const PLAIN = { least: 72, side: 8, below: 8 } as const;
const FACE = { least: 84, side: 4, below: 6 } as const;

export function Grid(props: { rows: readonly AppRow[]; at: Place }) {
    const width = signal(0);
    const shape = () => (props.rows[0]?.round ? FACE : PLAIN);
    const across = () => {
        const { least, side } = shape();
        return Math.max(1, Math.floor((width() + side) / (least + side)));
    };
    return (
        <View class="mx-[14px]" onLayout={({ bounds }) => width.set(bounds.size.width)}>
            <If when={width() > 0}>
                <List
                    viewport="parent"
                    each={props.rows}
                    keyExtractor={({ id }) => id}
                    numColumns={across()}
                    estimatedItemSize={shape().least + 8}
                    contentStyle={{ rowGap: shape().below, columnGap: shape().side }}
                >
                    {(row) => (
                        <If when={row().round} else={<Tile row={row()} at={props.at} />}>
                            <Face row={row()} at={props.at} />
                        </If>
                    )}
                </List>
            </If>
        </View>
    );
}

interface CellProps {
    row: AppRow;
    at: Place;
}

const go = ({ row, at }: CellProps) => at.desk.host.go(row.page!);

/** 一张图。鼠标停着看名字；手机上按住，浮起来的是大一些的它，写着名字。 */
function Tile(props: CellProps) {
    const open: Action = { label: '打开', icon: 'open', run: () => go(props) };
    return (
        <If when={!platform.desktop} else={<Picture {...props} />}>
            <Actions
                actions={props.row.page === undefined ? [] : [open]}
                title={props.row.title}
                preview={() => (
                    <View class="bg-card p-3">
                        <Image
                            src={srcOf(props.row)}
                            style={{ width: 220, height: 220, objectFit: 'contain' }}
                        />
                    </View>
                )}
            >
                {() => <Picture {...props} />}
            </Actions>
        </If>
    );
}

function Picture(props: CellProps) {
    return (
        <Tap
            row={props.row}
            at={props.at}
            tooltip={hint(() => props.row.title)}
            onPress={() => go(props)}
            class="aspect-square rounded-[10px] border-[1.5px] border-input bg-card p-[6px] hover:border-mine-line"
        >
            {() => (
                <Image
                    src={srcOf(props.row)}
                    accessibilityLabel={props.row.title}
                    class="flex-1"
                    style={{ objectFit: 'contain' }}
                />
            )}
        </Tap>
    );
}

const srcOf = ({ picture: address }: AppRow) =>
    (address && picture(connected(), address)()) || undefined;

/** 一个头像，下面是名字、小字和现在怎么样。 */
function Face(props: CellProps) {
    const faint = () => (props.row.tone === 'muted' ? 'opacity-50' : '');
    return (
        <View>
            <Tap
                row={props.row}
                at={props.at}
                tooltip={hint(() => props.row.title)}
                onPress={() => go(props)}
                class="items-center rounded-[10px] py-[6px]"
            >
                {() => (
                    <>
                        <Avatar row={props.row} size={46} class={faint()} />
                        <Text
                            class={`mt-[5px] max-w-full px-1 text-[13px] leading-[19px] font-medium text-foreground ${faint()}`}
                            style={{ numberOfLines: 1 }}
                        >
                            {props.row.title}
                        </Text>
                        <If when={props.row.line}>
                            {(line) => (
                                <Text
                                    class={`text-[11px] leading-[16px] ${props.row.tone === 'warn' ? WORDS.warn : WORDS.muted}`}
                                    style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                                >
                                    {line()}
                                </Text>
                            )}
                        </If>
                        <If when={noteOf(props.row, props.at)}>
                            {(note) => (
                                <View class="max-w-full flex-row items-center gap-px">
                                    <Text
                                        class="shrink text-[12px] leading-[18px] text-muted-foreground"
                                        style={{ numberOfLines: 1 }}
                                    >
                                        {note()}
                                    </Text>
                                    <If when={props.row.menu}>
                                        <Icon
                                            name="unfold"
                                            size={12}
                                            class="tint-muted-foreground"
                                        />
                                    </If>
                                </View>
                            )}
                        </If>
                    </>
                )}
            </Tap>
            <Failure
                desk={props.at.desk}
                block={spotOf(props.at, props.row)}
                class="text-center text-[12px]"
            />
        </View>
    );
}

/** 圆的头像；没读到时是名字的第一个字。 */
export function Avatar(props: { row: AppRow; size: number; class?: string }) {
    const size = () => ({ width: props.size, height: props.size });
    return (
        <View
            class={`items-center justify-center overflow-hidden rounded-full bg-mine ${props.class ?? ''}`}
            style={size()}
        >
            <Text
                class="font-semibold text-mine-foreground"
                style={{ fontSize: props.size * 0.37, lineHeight: props.size * 0.5 }}
            >
                {[...props.row.title][0]}
            </Text>
            <Image
                src={srcOf(props.row)}
                accessible={false}
                class="absolute inset-0"
                style={{ ...size(), objectFit: 'cover' }}
            />
            <View class="absolute inset-0 rounded-full border-[1.5px] border-line" />
        </View>
    );
}
