/** 只给测试用：数一数标题旁边的按钮建过几次，每建一次读一遍能做的事。 */
import { mount, signal, Text } from 'nsh';
import { createNavStack, NavStack } from 'nsh/base';
import { Window } from 'nsh/desktop';
import { Frame } from './src/pages/frame';

const nowhere = createNavStack(['page']);
const host = { act: async () => true, open: () => {}, go: () => {} };
const title = signal(0);
const counted = signal(0);
let built = 0;
const steps = () => {
    built += 1;
    return [];
};

mount(() => (
    <Window id="main">
        {() => (
            <NavStack state={nowhere} style={{ flex: 1 }}>
                {() => (
                    <Frame title={`第 ${title()} 个`} steps={steps()} host={host}>
                        <Text onPress={() => title.update((count) => count + 1)}>换标题</Text>
                        <Text onPress={() => counted.set(built)}>数一数</Text>
                        <Text>{`建过 ${counted()} 次`}</Text>
                    </Frame>
                )}
            </NavStack>
        )}
    </Window>
));
