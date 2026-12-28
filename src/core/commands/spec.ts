/**
 * 命令的说明：给 `command` 工具的 `/help`、网页的命令列表用。不引入 Node 模块，网页端可以引入这些类型。
 */

/** 一条注册过的命令，给帮助和网页列表用。 */
export interface CommandSpec {
    /** 完整的命令名，不带 `/`，例如 `异环 签到`。 */
    readonly name: string;
    /** 写法，例如 `/异环 配队 [角色]`。 */
    readonly usage: string;
    /** 一句话说明。 */
    readonly description: string;
    /** 是否只读。 */
    readonly readOnly: boolean;
    /** 是否只给聊天软件用：自家客户端上有更方便的入口，输入 `/` 时不列出。 */
    readonly chatOnly: boolean;
    /** 所属功能的编号。 */
    readonly feature: string;
}

/** 一个功能的说明和它的命令，给帮助用。 */
export interface FeatureSpec {
    /** 功能编号。 */
    readonly id: string;
    /** 名称。 */
    readonly title: string;
    /** 入口命令的名字，例如 `异环`，其他命令都写在它后面；命令各自独立时为 null。 */
    readonly entry: string | null;
    /** 入口的短写，例如 `ys`；没有时为 null。 */
    readonly short: string | null;
    /** 一句话说明。 */
    readonly description: string;
    /** 完整说明。 */
    readonly reference: string;
    /** 命令。 */
    readonly commands: readonly CommandSpec[];
}
