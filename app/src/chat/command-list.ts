/**
 * 输入 `/` 时列出的命令。一开始只有每个功能一项，选了就打开它的第一页；接着打字才到各个功能里面找，
 * 所以功能再多，刚打开时也只有几行。App 用的也是这一份。
 */

/** 一条能用的命令，见 {@link CommandChoice}。网页和 App 收到的都有这些。 */
interface Listed {
    readonly name: string;
    readonly usage: string;
    readonly description: string;
    /** 只给聊天软件用的不列。 */
    readonly chatOnly?: boolean;
}

/** 一个功能：名称，入口命令和它的短写（没有时为 null），和它的命令。 */
interface ListedFeature {
    readonly title: string;
    readonly entry: string | null;
    readonly short: string | null;
    readonly commands: readonly Listed[];
}

/** 列表里的一项。 */
export interface CommandChoice {
    /** 显示的名称，例如 `异环`、`异环 › 签到`。 */
    readonly label: string;
    /** 一句话说明。 */
    readonly description: string;
    /** 选中后写进输入框的命令。 */
    readonly command: string;
    /** 有必须自己填的参数，不能选中就运行。 */
    readonly incomplete: boolean;
}

/** 大小写和空格都不算，`/异环签到` 和 `/异环 签到` 是同一条命令。 */
function plain(text: string): string {
    return text.replaceAll(/\s+/g, '').toLowerCase();
}

/** 一条命令在它的功能里叫什么；入口自己是空字符串。 */
function actionOf(feature: ListedFeature, spec: Listed): string {
    return feature.entry === null ? spec.name : spec.name.slice(feature.entry.length).trim();
}

function choice(feature: ListedFeature, spec: Listed): CommandChoice {
    const action = actionOf(feature, spec);
    const parts = feature.entry === null ? [action] : [feature.title, action];
    return {
        label: parts.filter(Boolean).join(' › '),
        description: spec.description,
        command: `/${spec.name}`,
        incomplete: spec.usage.includes('<'),
    };
}

/**
 * 按输入框里的字列出命令。
 *
 * @param features - 能用的功能。
 * @param draft - 输入框里的全部内容。
 * @returns 要列出的命令，名字以所输文字开头的在前；不是在输命令名时为空。
 */
export function commandChoices(features: readonly ListedFeature[], draft: string): CommandChoice[] {
    if (!/^\/[^/\n]*$/.test(draft)) return [];
    const typed = plain(draft.slice(1));
    const found = features.flatMap((feature) => {
        const names = [feature.title, feature.entry ?? '', feature.short ?? '']
            .filter(Boolean)
            .map(plain);
        // 已经打出了功能的名字，后面的字只在这个功能里找
        const inside =
            feature.entry === null ? undefined : names.find((name) => typed.startsWith(name));
        return feature.commands.flatMap((spec) => {
            if (spec.chatOnly) return [];
            const action = plain(actionOf(feature, spec));
            const wanted = inside === undefined ? typed : typed.slice(inside.length);
            const matches = (text: string) => ({
                hit: text.includes(wanted),
                first: text.startsWith(wanted),
            });
            const tries =
                action === ''
                    ? inside === undefined
                        ? names.map(matches)
                        : [{ hit: wanted === '', first: true }]
                    : feature.entry !== null && wanted === ''
                      ? []
                      : [matches(action)];
            return tries.some(({ hit }) => hit)
                ? [
                      {
                          item: choice(feature, spec),
                          first: tries.some(({ hit, first }) => hit && first),
                      },
                  ]
                : [];
        });
    });
    return [...found.filter(({ first }) => first), ...found.filter(({ first }) => !first)].map(
        ({ item }) => item,
    );
}

/** 输入框里写的是不是正好这条命令。 */
export function isTyped(draft: string, { command }: CommandChoice): boolean {
    return plain(draft) === plain(command);
}
