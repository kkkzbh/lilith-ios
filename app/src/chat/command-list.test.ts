/** 输入 `/` 时列出的命令。 */
import { describe, expect, test } from 'nsh/test';
import type { CommandSpec, FeatureSpec } from '../../../src/core/commands/spec';
import { commandChoices, isTyped } from './command-list';

const command = (feature: string, usage: string, more: Partial<CommandSpec> = {}): CommandSpec => ({
    name: usage.replace(/ [<[].*/, ''),
    usage: `/${usage}`,
    description: '',
    readOnly: true,
    chatOnly: false,
    feature,
    ...more,
});
const feature = (
    id: string,
    title: string,
    entry: string | null,
    commands: CommandSpec[],
    short: string | null = null,
): FeatureSpec => ({ id, title, entry, short, description: '', reference: '', commands });

const FEATURES = [
    feature('codeforces', 'Codeforces', 'cf', [
        command('codeforces', 'cf [用户名]'),
        command('codeforces', 'cf 曲线 <用户名>'),
    ]),
    feature(
        'nte',
        '异环',
        '异环',
        [
            command('nte', '异环'),
            command('nte', '异环 签到日历'),
            command('nte', '异环 签到'),
            command('nte', '异环 自动签到'),
        ],
        'yh',
    ),
    feature('session', '会话', null, [
        command('session', '任务 [序号]', { chatOnly: true }),
        command('session', 'clear'),
    ]),
];

const labels = (draft: string) => commandChoices(FEATURES, draft).map(({ label }) => label);

describe('command list', () => {
    for (const [about, draft, expected] of [
        ['一开始只列功能', '/', ['Codeforces', '异环', 'clear']],
        ['按入口找功能', '/cf', ['Codeforces']],
        ['按名称找功能', '/code', ['Codeforces']],
        ['按短写找功能', '/yh', ['异环']],
        ['短写后面接着找动作', '/yh自动', ['异环 › 自动签到']],
        ['打出功能名时不把里面的都倒出来', '/异环', ['异环']],
        [
            '跨功能找动作，开头对得上的在前',
            '/签到',
            ['异环 › 签到日历', '异环 › 签到', '异环 › 自动签到'],
        ],
        [
            '有没有空格都在这个功能里找',
            '/异环 签',
            ['异环 › 签到日历', '异环 › 签到', '异环 › 自动签到'],
        ],
        ['有没有空格都在这个功能里找', '/异环自', ['异环 › 自动签到']],
        ['只给聊天软件用的不列', '/任务', []],
        ['后面是参数时收起', '/cf tourist', []],
        ['路径不是命令', '/home/a', []],
        ['普通的话', '异环', []],
    ] as const) {
        test(`${about}：${draft}`, () => {
            expect(labels(draft)).toEqual(expected);
        });
    }

    test('marks a command that still needs an argument', () => {
        expect(commandChoices(FEATURES, '/曲线')).toMatchObject([
            { command: '/cf 曲线', incomplete: true },
        ]);
        expect(commandChoices(FEATURES, '/cf')).toMatchObject([
            { command: '/cf', incomplete: false },
        ]);
    });

    test('knows a command that is typed in full, with or without the space', () => {
        const [first] = commandChoices(FEATURES, '/异环签到日');

        expect(isTyped('/异环签到日历', first!)).toBe(true);
        expect(isTyped('/异环 签到日历', first!)).toBe(true);
        expect(isTyped('/异环签到', first!)).toBe(false);
    });
});
