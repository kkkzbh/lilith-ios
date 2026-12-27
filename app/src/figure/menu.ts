/** 右键点她打开的菜单。 */
import { type Point } from 'nsh';
import { Application, Menu, type MenuItem } from 'nsh/desktop';
import type { AppTopic } from '../../../src/host/app/contract';
import { muted, toggleMuted } from '../portrait/live';
import { agent } from '../bot/chat';
import { place, unfoldBeside } from '../place';
import { openScreen } from '../routes';
import { foldBeside, talk } from './beside';
import { can, posture } from './desktop';
import { adorn, ask, topic, topics, wardrobe, wearing } from './her';
import { mark, playing } from './playing';

/** 对方能让她做的姿势。 */
const POSTURES = {
    stand: '站着',
    sofa: '坐沙发',
    pajamas: '换睡衣',
    lie: '趴一会儿',
    sleep: '去睡觉',
    peek: '躲起来',
} as const;

/** 菜单里不归她自己管的几项。 */
export interface Errands {
    /** 打开对话窗口。 */
    readonly onWindow: () => void;
    /** 回到窗口里。 */
    readonly onBack: () => void;
}

/** 在鼠标那里打开。 */
export function openMenu(at: Point, { onWindow, onBack }: Errands): void {
    const beside = place() === 'beside';
    // 能戴的，同一处的排在一起
    const places = Object.entries(wardrobe()).filter(([, names]) => names.length > 0);
    void Menu.popup(
        [
            topics().length > 0 && { label: '和她聊聊', submenu: chat(topics()) },
            playing() && { label: '刚才该说话', onSelect: () => mark(null, 'missed') },
            !playing() && {
                label: '换个姿势',
                submenu: Object.entries(POSTURES)
                    .filter(([name]) => can(name))
                    .map(([name, label]) => ({
                        label,
                        checked: posture() === name,
                        onSelect: () => ask(name),
                    })),
            },
            places.length > 0 && {
                label: '打扮',
                submenu: places.flatMap(([place, names], index) => [
                    index > 0 && { type: 'separator' as const },
                    ...names.map((name) => ({
                        label: name,
                        checked: wearing(place, name),
                        onSelect: () => adorn(place, name),
                    })),
                ]),
            },
            { type: 'separator' },
            beside
                ? { label: '收起对话', onSelect: foldBeside }
                : { label: '展开对话', onSelect: unfoldBeside },
            place() !== 'window' && { label: '打开对话窗口', onSelect: onWindow },
            { label: '任务和设置', onSelect: settings },
            { type: 'separator' },
            { label: muted() ? '出声' : '静音', onSelect: toggleMuted },
            { label: '回到窗口里', onSelect: onBack },
            { label: '退出', onSelect: () => Application.quit() },
        ],
        at,
    );
}

function settings(): void {
    talk();
    openScreen(agent()!.home, true);
}

/** 和她聊的话，一层层点下去；`path` 是前面每一层选了第几个。 */
const chat = (all: readonly AppTopic[], path: readonly number[] = []): MenuItem[] =>
    all.map(({ text, topics: below }, index) => {
        const here = [...path, index];
        return below
            ? { label: text, submenu: chat(below, here) }
            : { label: text, onSelect: () => topic(here) };
    });
