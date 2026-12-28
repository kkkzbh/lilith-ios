/** 手机的相机，对着二维码认出里面的字；相机用不了时说原因。 */
import { type JSX, nativeComponent, signal, Text, View } from 'nsh';
import { AppSettings } from 'nsh/mobile';
import { Button } from './button';
import { Face } from './portrait';

const Camera = nativeComponent<
    {},
    { code: { text: string }; failed: { denied: boolean; message: string } }
>('lilith.scanner', { props: [], events: ['code', 'failed'] });

/** 占满外面给它的地方。一直对着时，每次认出来都叫 `onCode`。 */
export function Scanner(props: { onCode: (text: string) => void }): JSX.Element {
    /** 相机用不了的原因。 */
    const blind = signal<{ readonly text: string; readonly denied: boolean } | null>(null);
    return (
        <If
            when={blind()}
            else={
                <Camera
                    onCode={({ text }) => props.onCode(text)}
                    onFailed={({ denied, message }) =>
                        blind.set({ denied, text: denied ? '没有允许使用相机' : message })
                    }
                    style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
                />
            }
        >
            {(why) => (
                <View class="flex-1 items-center justify-center gap-3 px-6">
                    <Face size={88} />
                    <Text class="text-center text-[15px] text-muted-foreground">{why().text}</Text>
                    <If when={why().denied && AppSettings.available()}>
                        <Button
                            quiet
                            label="打开系统设置"
                            onPress={() => void AppSettings.open()}
                        />
                    </If>
                </View>
            )}
        </If>
    );
}
