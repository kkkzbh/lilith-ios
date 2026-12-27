/** 下载一个文件，换成它本来的名字，再交给系统的分享菜单。 */
import { mount, signal, Text } from 'nsh';
import { Files } from 'lilith-native';
import { Share } from 'nsh-extra';

const said = signal('');

async function send(): Promise<void> {
    const src = await Files.download('https://bot.example.com/files/9', 'k-1', 'files-9');
    const { action } = await Share.show({ files: [await Files.named(src, '../周末 计划.pdf')] });
    said.set(action);
}

mount(() => (
    <Text onPress={() => void send().catch((error: Error) => said.set(error.message))}>
        {() => said() || '分享'}
    </Text>
));
