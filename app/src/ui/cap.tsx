/** 旁白框：墨色的底，贴着格子的左上角，写这一格是什么。 */
import { Text, View } from 'nsh';

/** 格子里的格子用 `quiet`，浅色的底。 */
export function Cap(props: { children: string; quiet?: boolean }) {
    return (
        <View
            class={`max-w-full self-start px-[11px] pt-[3px] pb-1 ${props.quiet ? 'bg-muted' : 'bg-line'}`}
        >
            <Text
                class={`text-[12px] leading-[18px] font-bold ${props.quiet ? 'text-foreground' : 'text-card'}`}
                style={{ numberOfLines: 1, letterSpacing: 1 }}
            >
                {props.children}
            </Text>
        </View>
    );
}
