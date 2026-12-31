/**
 * 窗口最上面的一行。
 *
 * 电脑上内容铺满整个窗口，系统的窗口按钮浮在最上面：一页的图标、返回和标题就排在那一行里，底色铺到顶，空着的地方拖得动
 * 窗口。全屏时没有窗口按钮，这一行还在。手机上从状态栏下面开始。
 */
import { type JSX, safeArea, View } from 'nsh';
import { TitleBar } from 'nsh/base';
import { titleBar } from 'nsh/desktop';
import { look } from '../place';

/** 这一行有多高，窗口按钮在它正中。 */
export const TOP_ROW = 44;
/** 对话和图片离窗口顶边再远一点，不和窗口按钮挤在一起。 */
const CLEAR = 34;

/** 不排成一行的，从窗口顶边让开多少。 */
export const headroom = (): number =>
    safeArea().top + (look() === 'window' && titleBar().height > 0 ? CLEAR : 0);

/** 一页最上面的一行。挨着窗口按钮的那一头自己让开。 */
export function TopRow(props: {
    /** 省略时是 {@link TOP_ROW}，不算状态栏。 */
    height?: number;
    class?: string;
    /** 里面的左右留多少。 */
    inside?: string;
    children: JSX.Element;
}) {
    return (
        <TitleBar
            class={props.class}
            style={{
                height: (props.height ?? TOP_ROW) + safeArea().top,
                paddingTop: safeArea().top,
            }}
            // 她旁边的那一页跟着她走，不能单独拖
            desktop={{ windowDrag: look() === 'window' }}
        >
            <View class={`min-w-0 flex-1 flex-row items-center gap-1 ${props.inside ?? 'px-3'}`}>
                {props.children}
            </View>
        </TitleBar>
    );
}

/** 最上面没有排成一行的页面，也要有地方拖窗口。 */
export function DragStrip() {
    return (
        <If when={look() === 'window' && titleBar().height > 0}>
            <View
                testID="drag-strip"
                accessibilityElementsHidden
                class="absolute top-0 right-0 left-0"
                style={{ height: titleBar().height }}
                desktop={{ windowDrag: true }}
            />
        </If>
    );
}
