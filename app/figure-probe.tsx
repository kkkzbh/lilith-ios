/**
 * 只给测试用：把会动的她画不画写成字。nsh 的 `app.nativeProps` 还读不到 `gpuView` 的属性，能读以后删掉这个
 * 文件，直接在页面上看。
 */
import { mount, Text } from 'nsh';
import { Window } from 'nsh/desktop';
import { present } from './src/portrait/live';

mount(() => <Window id="main">{() => <Text>{present() ? '在画' : '停住'}</Text>}</Window>);
