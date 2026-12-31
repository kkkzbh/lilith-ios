/** 只管这台设备的设置：主题、亮暗和字号。 */
import { type JSX, Text, View } from 'nsh';
import { appearance, type SchemeChoice, wear } from '../ui/appearance';
import { Bubble } from '../ui/bubble';
import { colorsOf, type PaletteName, PALETTES } from '../ui/palettes';
import { Press } from '../ui/press';
import { LEVELS, zoomed, zoomTo } from '../ui/zoom';
import { Tick } from './model-menu';
import { Column } from './screen-page';

const SCHEMES: readonly { readonly value: SchemeChoice; readonly label: string }[] = [
    { value: 'system', label: '跟随系统' },
    { value: 'light', label: '亮' },
    { value: 'dark', label: '暗' },
];

export function General() {
    return (
        <Column>
            <Section title="主题">
                <Bubble tone="plain" class="p-4">
                    <View
                        role="radiogroup"
                        accessibilityLabel="主题"
                        class="flex-row items-start gap-3"
                    >
                        <Each of={Object.keys(PALETTES) as PaletteName[]}>
                            {(name) => <Palette name={name()} />}
                        </Each>
                    </View>
                </Bubble>
            </Section>
            <Section title="亮暗">
                <Slots
                    label="亮暗"
                    count={SCHEMES.length}
                    at={SCHEMES.findIndex(({ value }) => value === appearance().scheme)}
                    height={44}
                    nameOf={(index) => SCHEMES[index]!.label}
                    onPick={(index) => wear({ scheme: SCHEMES[index]!.value })}
                >
                    {(index) => (
                        <Text class="text-[14px] leading-[21px] font-semibold text-foreground">
                            {SCHEMES[index]!.label}
                        </Text>
                    )}
                </Slots>
            </Section>
            <Section title="字号">
                <Slots
                    label="字号"
                    count={LEVELS.length}
                    at={zoomed()}
                    height={48}
                    nameOf={(index) => `${Math.round(LEVELS[index]! * 100)}%`}
                    onPick={zoomTo}
                >
                    {(index) => (
                        <Text
                            allowFontScaling={false}
                            class="font-semibold text-foreground"
                            style={{ fontSize: 15 * LEVELS[index]! }}
                        >
                            字
                        </Text>
                    )}
                </Slots>
            </Section>
            <Text class="px-[6px] text-[13px] leading-[20px] text-secondary-foreground">
                这三项只影响这台设备
            </Text>
        </Column>
    );
}

function Section(props: { title: string; children: JSX.Element }) {
    return (
        <View>
            <Text
                role="header"
                class="px-[6px] text-[15px] leading-[32px] font-bold text-foreground"
            >
                {props.title}
            </Text>
            {props.children}
        </View>
    );
}

/** 并排的几格里挑一个，底下垫着的一块滑过去。 */
function Slots(props: {
    label: string;
    count: number;
    at: number;
    height: number;
    nameOf: (index: number) => string;
    onPick: (index: number) => void;
    children: (index: number) => JSX.Element;
}) {
    const share = () => 100 / props.count;
    return (
        <Bubble tone="plain" class="p-1">
            <View role="radiogroup" accessibilityLabel={props.label} class="flex-row">
                <View
                    class="absolute inset-y-0 left-0 rounded-[12px] bg-accent transition-transform duration-[340ms] ease-[cubic-bezier(0.22,0.85,0.2,1)]"
                    style={{
                        width: `${share()}%`,
                        transform: `translateX(${Math.max(0, props.at) * 100}%)`,
                    }}
                />
                <Each of={Array.from({ length: props.count }, (_, index) => index)}>
                    {(index) => (
                        <Press
                            inset
                            role="radio"
                            accessibilityLabel={props.nameOf(index())}
                            accessibilityState={{ checked: index() === props.at }}
                            onPress={() => props.onPick(index())}
                            class="flex-1 items-center justify-center rounded-[12px] transition-transform duration-150 active:scale-[0.96]"
                            style={{ minHeight: props.height }}
                        >
                            {props.children(index())}
                        </Press>
                    )}
                </Each>
            </View>
        </Bubble>
    );
}

/** 一套主题：亮的一半和暗的一半斜着拼成一小幅窗口，下面写名字。 */
function Palette(props: { name: PaletteName }) {
    const on = () => appearance().palette === props.name;
    return (
        <Press
            role="radio"
            accessibilityLabel={`${PALETTES[props.name].name}，${PALETTES[props.name].note}`}
            accessibilityState={{ checked: on() }}
            onPress={() => wear({ palette: props.name })}
            class="min-w-0 flex-1 rounded-[14px] transition-transform duration-150 active:scale-[0.98]"
        >
            <View class="h-[120px] overflow-hidden rounded-[14px]">
                <Miniature name={props.name} scheme="light" />
                <Miniature name={props.name} scheme="dark" />
                <View class="absolute inset-0 rounded-[14px] border-[1.5px] border-line" />
            </View>
            <View class="min-h-[49px] flex-row items-center gap-2 px-[2px] pt-[9px]">
                <View class="min-w-0 flex-1">
                    <Text class="text-[14px] leading-[21px] font-bold text-foreground">
                        {PALETTES[props.name].name}
                    </Text>
                    <Text class="text-[13px] leading-[19px] text-secondary-foreground">
                        {PALETTES[props.name].note}
                    </Text>
                </View>
                <If when={on()}>
                    <Tick />
                </If>
            </View>
        </Press>
    );
}

/** 缩得很小的窗口，用这套主题自己的颜色：左边三句话，右边一栏里两张卡。暗的只画右下那一半。 */
function Miniature(props: { name: PaletteName; scheme: 'light' | 'dark' }) {
    const colors = () => colorsOf(props.name, props.scheme);
    const box = (fill: string, line: string) => ({
        position: 'absolute' as const,
        borderWidth: 1.5,
        borderRadius: 7,
        borderColor: line,
        backgroundColor: fill,
    });
    return (
        <View
            accessibilityElementsHidden
            class="absolute inset-0"
            style={{
                backgroundColor: colors().background,
                clipPath:
                    props.scheme === 'dark'
                        ? 'polygon(58% 0%, 100% 0%, 100% 100%, 42% 100%)'
                        : undefined,
                pointerEvents: 'none',
            }}
        >
            <View
                class="absolute inset-y-0 right-0 w-[36%]"
                style={{ backgroundColor: colors().panel }}
            />
            <View
                style={{
                    ...box(colors().card, colors().line),
                    left: '8%',
                    top: '18%',
                    width: '34%',
                    height: 14,
                }}
            />
            <View
                style={{
                    ...box(colors().mine, colors()['mine-line']),
                    left: '26%',
                    top: '43%',
                    width: '30%',
                    height: 14,
                }}
            />
            <View
                style={{
                    ...box(colors().card, colors().line),
                    left: '8%',
                    top: '68%',
                    width: '42%',
                    height: 14,
                }}
            />
            <View
                style={{
                    ...box(colors().card, colors().line),
                    right: '5%',
                    top: '18%',
                    width: '26%',
                    height: 14,
                }}
            />
            <View
                style={{
                    ...box(colors().card, colors().line),
                    right: '5%',
                    bottom: '14%',
                    width: '26%',
                    height: '34%',
                }}
            />
            <View
                style={{
                    position: 'absolute',
                    right: '26%',
                    bottom: '33%',
                    width: 5,
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: colors().destructive,
                }}
            />
        </View>
    );
}
