import { describe, expect, test } from 'nsh/test';
import { Aside } from './aside';

/** 一场可以快进的游戏。 */
function playing() {
    const world = { now: 0, free: true };
    const said: string[] = [];
    const aside = new Aside(
        () => world.free,
        ({ text }) => said.push(text),
        () => world.now,
    );
    return { world, said, aside, offer: (text: string) => aside.offer({ id: text, text }) };
}

describe('看着游戏插话', () => {
    test('没人说话就马上说，有人在说就等他说完', () => {
        const { aside, said, offer } = playing();
        aside.setOpen(true);
        offer('趁安静');
        aside.setOpen(false);
        offer('等他说完');
        expect(said).toEqual(['趁安静']);
        aside.setOpen(true);
        expect(said).toEqual(['趁安静', '等他说完']);
    });

    test('她自己正在说别的，说完了再接上', () => {
        const { world, aside, said, offer } = playing();
        aside.setOpen(true);
        world.free = false;
        offer('接着说');
        expect(said).toEqual([]);
        world.free = true;
        aside.attempt();
        expect(said).toEqual(['接着说']);
    });

    test('过了时候就算了', () => {
        const { world, aside, said, offer } = playing();
        offer('这下来不及了');
        world.now = 8_001;
        aside.setOpen(true);
        aside.setOpen(false);
        offer('换了个场景');
        aside.drop();
        aside.setOpen(true);
        expect(said).toEqual([]);
    });

    test('只留最新的一句', () => {
        const { aside, said, offer } = playing();
        offer('刚才那个');
        offer('现在这个');
        aside.setOpen(true);
        expect(said).toEqual(['现在这个']);
    });
});
