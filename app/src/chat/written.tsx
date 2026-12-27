/** 原样画出来的一段话，不认记号。平常就是一段文字；在里面找到了要找的，换成能垫底色的画法，排版一样。 */
import { Text } from 'nsh';
import { foundIn } from './find';
import { Markdown } from './markdown';

/** `id`：是哪一条里的。 */
export function Written(props: {
    id: string;
    text: string;
    class: string;
    /** 旁白先念的：这句是谁说的。 */
    by?: string;
}) {
    return (
        <If
            when={foundIn(props.id)}
            else={
                <Text
                    class={props.class}
                    accessibilityLabel={props.by && `${props.by}：${props.text}`}
                >
                    {props.text}
                </Text>
            }
        >
            {(marks) => <Markdown plain text={props.text} marks={marks()} class={props.class} />}
        </If>
    );
}
