/** 她写的 Markdown，按对话里的字号排。 */
import { Clipboard, colorScheme, effect, signal, Text, View } from 'nsh';
import {
    TextView,
    type TextViewCodeBlock,
    type TextViewDocument,
    type TextViewInline,
    type TextViewRange,
    type TextViewRef,
} from 'nsh/base';
import type { AppItem } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { openPage } from '../routes';
import { browse } from '../ui/browse';
import { HOVER } from '../ui/hover';
import { Press } from '../ui/press';

// 聊天里换行就是换行
const OPTIONS = { preserveLineBreaks: true };
const TEXT_ONLY = { ...OPTIONS, images: false };

/** 在链接上点右键能做的事。 */
const LINK_MENU = [
    { id: 'openLink', label: '打开链接' },
    { id: 'copyLink', label: '复制链接' },
];

/** 链接能交给系统打开的几种，和网页一样；别的会点开任意一个 App。 */
const OUTWARD = /^(?:https?|mailto|tel):/i;

function follow(url: string): void {
    const { base } = connected().account;
    // Bot 自己的网页在 App 里打开，别的交给浏览器
    if (url.startsWith('/agent/')) openPage(url);
    else if (url.startsWith(`${base}/agent/`)) openPage(url.slice(base.length));
    else if (OUTWARD.test(url)) browse(url);
}

/** 用得上 Markdown 或者带着网址的才按 Markdown 画，平常说话直接画字，省一遍解析。 */
const MARKED = /[*_`#>|[\]~$<]|https?:|^\s*(?:[-+]|\d+[.)])\s|\n\s*\n/m;
/** 这一条按 Markdown 画；自己的话写成什么样就是什么样。 */
export const isMarked = ({ side, text }: AppItem): boolean =>
    side === 'theirs' && MARKED.test(text);

/** 画出来的字，不带 Markdown 的记号。 */
export function plainOf(item: AppItem): string {
    return isMarked(item) ? TextView.plainText(TextView.parse(item.text, OPTIONS)) : item.text;
}

const asWritten = (text: string): TextViewDocument => ({
    blocks: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** 正在找的字在这一段里的几处，`current` 是正看着的那一处。 */
export interface Marks {
    readonly matches: TextViewRange[];
    readonly current: number | null;
    /** `current` 是不是刚挪到、还没露出来过；只有第一次问时是。 */
    readonly arrived?: () => boolean;
}

export function Markdown(props: {
    text: string;
    /** 原样画出来，不认记号。 */
    plain?: boolean;
    /** 找到的几处垫上底色，正看着的那一处挪到看得见的地方。 */
    marks?: Marks | null;
    /** 定颜色，默认是她气泡里的字。 */
    class?: string;
    selectable?: boolean;
    /** 不加载里面的图片，只写它的替代文字。 */
    textOnly?: boolean;
}) {
    let view: TextViewRef | undefined;
    /** 落在这一块代码里的几处，位置从代码开头数。 */
    const marksIn = (code: string): Marks | null => {
        const { marks } = props;
        if (!marks) return null;
        const from = TextView.plainText(TextView.parse(props.text, OPTIONS)).indexOf(code);
        const looking = marks.current === null ? null : marks.matches[marks.current];
        const inside = marks.matches.filter(
            ({ start, end }) => from >= 0 && start >= from && end <= from + code.length,
        );
        if (inside.length === 0) return null;
        const here = inside.indexOf(looking!);
        return {
            matches: inside.map(({ start, end }) => ({ start: start - from, end: end - from })),
            current: here < 0 ? null : here,
        };
    };
    effect(() => {
        const { matches, current, arrived } = props.marks ?? { matches: [], current: null };
        if (current !== null && arrived?.()) void view?.revealRange(matches[current]!);
    });
    return (
        <TextView
            ref={(one: TextViewRef) => (view = one)}
            {...(props.plain ? { document: asWritten(props.text) } : { markdown: props.text })}
            searchMatches={props.marks?.matches}
            currentSearchMatch={props.marks?.current}
            options={props.textOnly ? TEXT_ONLY : OPTIONS}
            onLinkPress={({ url }) => follow(url)}
            selectable={props.selectable}
            contextMenu={LINK_MENU}
            renderCodeBlock={(code) => <Code code={code} marks={marksIn(code.code)} />}
            class={`gap-[6px] text-[15px] leading-[23px] ${props.class ?? 'text-theirs-foreground'}`}
            classes={{
                heading1: 'mt-1 text-[17px] leading-[23px] font-semibold',
                heading2: 'mt-1 text-[16px] leading-[22px] font-semibold',
                heading: 'mt-1 text-[15px] leading-[20px] font-semibold',
                link: 'text-primary-strong underline',
                code: 'rounded-[5px] bg-muted text-[13px]',
                blockquote: 'border-l-[3px] border-input pl-3 text-secondary-foreground',
                table: 'rounded-[10px] border border-border text-[14px]',
                tableCell: 'border-t border-border px-[10px] py-[5px]',
            }}
        />
    );
}

/** 找到的几处垫的底色，和 nsh 在别的字下面垫的一样；正看着的那一处浓一些。 */
const matchColor = (current: boolean) =>
    `${colorScheme() === 'dark' ? '#d97706' : '#fbbf24'}${current ? '8c' : '40'}`;

/** 复制以后“已复制”留多久（毫秒）。 */
const COPIED_MS = 1500;

/** 找到的几处垫上底色。nsh 只在代码块外面垫，所以这一块先不分语法颜色，长的行折下来，免得找到的在右边看不见。 */
function marked({ code }: TextViewCodeBlock, { matches, current }: Marks): TextViewInline[] {
    const said = (from: number, to?: number): TextViewInline => ({
        type: 'text',
        text: code.slice(from, to),
    });
    return [
        ...matches.flatMap(({ start, end }, index): TextViewInline[] => [
            said(matches[index - 1]?.end ?? 0, start),
            {
                type: 'highlight',
                color: matchColor(index === current),
                content: [said(start, end)],
            },
        ]),
        said(matches.at(-1)!.end),
    ];
}

/** 代码块：上面一条写着是什么语言，能整段复制；代码长了横着滚。和网页的 `.code-block` 一样。 */
function Code(props: { code: TextViewCodeBlock; marks: Marks | null }) {
    const copied = signal(false);
    const copy = () => {
        void Clipboard.writeText(props.code.code);
        copied.set(true);
        setTimeout(() => copied.set(false), COPIED_MS);
    };
    return (
        <View testID="code" class="max-w-full rounded-[10px] border-[1.5px] border-input bg-muted">
            <View class="flex-row items-center justify-between border-b border-border py-[3px] pr-1 pl-3 select-none">
                <Text class="text-[12px] leading-[18px] text-muted-foreground">
                    {props.code.language ?? ''}
                </Text>
                <Press
                    onPress={copy}
                    class={`rounded-[7px] px-2 py-[2px] active:opacity-70 ${HOVER}`}
                >
                    <Text class="text-[12px] leading-[18px] text-secondary-foreground">
                        {copied() ? '已复制' : '复制'}
                    </Text>
                </Press>
            </View>
            <TextView
                document={{
                    blocks: [
                        {
                            type: 'codeBlock',
                            ...props.code,
                            ...(props.marks && {
                                content: marked(props.code, props.marks),
                                wrap: true,
                            }),
                        },
                    ],
                }}
                classes={{
                    highlight: 'rounded-[2px] text-foreground',
                    codeBlock: 'rounded-none border-0 bg-transparent',
                    codeBlockCode: 'px-3 py-[10px] text-[13px] leading-[20px]',
                }}
            />
        </View>
    );
}
