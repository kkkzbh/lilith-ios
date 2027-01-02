/**
 * App 和 Bot 之间的接口约定，地址都在 `/api/app/v1` 下。App 的源码直接引用；网页是同一份 App 编成的，用的也是它。
 *
 * 装在手机和电脑上的 App 常常比 Bot 旧，所以单独约定一套，不受内部结构变化影响。同一个版本里只许增加：新的字段、新的 {@link AppItem.kind}。App 忽略不认识的字段，
 * 不认识的种类按 `text` 显示成普通气泡，有 `card` 的照卡片显示。要改掉已有的含义时另开一个版本。
 *
 * 对话以外的页面和要对方操作的卡片，App 都不认识具体是什么：Bot 把内容和能做的事写成一串 {@link AppBlock}，
 * App 只有一套画法。以后加功能、加设置只改 Bot，手机上的 App 不用更新就有。
 *
 * 不用密钥就能调的。给浏览器的密钥放进脚本读不到的 Cookie，不写在回答里：前两条总是这样，别的写上 `browser: true` 时这样。
 *
 * - `GET /about`：那里是哪个服务端，返回 {@link AppAbout}。App 在 Tailscale 里挨个问，找出哪台电脑上开着。
 * - `GET /entry`：还没连上的浏览器能怎么进来，返回 {@link AppEntry}。
 * - `POST /claim` `{ name, password, code? }`：还没有人设置过时定下登录密码，把这个浏览器登记成第一台，返回
 *   {@link AppPaired}。`code` 是设置链接里的，什么时候不用见 `devices/claimant.ts`；不该让对方设置时返回 `setup_link`
 *   （403），已经有人设置过返回 `claimed`（409），密码太短返回 `password`（400）。
 * - `POST /login` `{ name, password }`：用密码登记这个浏览器，返回 {@link AppPaired}；密码不对返回 `wrong_password`
 *   （403），错得太多返回 `too_many`（429）。
 * - `POST /pair` `{ code, name, browser? }`：拿二维码里的码换这台设备的密钥，返回 {@link AppPaired}；码不能用返回
 *   `invalid_code`（403）。
 * - `POST /apply` `{ name }`：申请连接，返回 {@link AppApplied}。配对码显示给对方看，由对方在已经连着的设备上批准；太多
 *   设备在等时返回 `busy`（429），服务端还没有人设置过、没人能批准时返回 `unclaimed`（409）。
 * - `POST /apply/wait` `{ ticket, browser? }`：问批准了没有。批准了返回 201 {@link AppPaired}，只给这一次；十几秒还没有人
 *   决定返回 202，再问；拒绝了是 `refused`、过期了是 `expired`（403）。
 * - `POST /apply/cancel` `{ ticket }`：不等了。
 * - `POST /hello` `{ nonce, proof }`：把密钥发给一个新地址之前，先确认那里是配对过的服务端，见 {@link AppVouched}；不
 *   认得这台设备时返回 `unpaired`（401），带着 `server`，是那个服务端的编号，见 {@link AppServer.id}。
 *
 * 要密钥的：
 *
 * - `DELETE /device`：去掉自己这台设备，密钥从此作废。App 配好对又用不上时调，例如密钥没能存下来。
 * - `GET /stream?cursor=`：SSE，每帧是一个 {@link AppUpdate}。第一帧补上 `cursor` 之后错过的一切，之后
 *   有变化就推。每 25 秒有一行注释，久等不到就是断了。
 * - `GET /items?before=<seq>&limit=`：往前翻，返回 {@link AppPage}。
 * - `GET /find?words=&before=<seq>`：更早的里面哪几条写着这段字，返回 {@link AppFound}。
 * - `GET /news?origin=&after=<seq>&sent=&wait=`：App 看不见时问有什么要提醒对方的，返回 {@link AppNews}。`after` 是 App
 *   离开前对话到哪一条了，`origin` 是那时的 {@link AppUpdate.origin}，和现在的不一样时从头算；`sent` 是那时还在送的
 *   消息的编号，用逗号隔开。`wait` 是等到有几句要提醒的再回答，做着的事都做完了、一直没有新的话时也回答；等的时候每隔
 *   一阵有一个空行，回答在最后一行。
 * - `POST /messages` `{ id, text, files, said?, quoted? }`：发消息，`id` 由 App 生成，重发不会重复，返回 202 {@link AppAccepted}。
 *   `text` 最长 {@link MESSAGE_CHARS}，再长的当文本文件带上。`said` 是她刚才在 App 里随口说的几句（见 {@link AppScript}），智能体自己还不知道。
 *   `quoted` 是回复的那一条的 `seq`；是命令，或者没有那一条时不算。
 * - `POST /reactions` `{ seq, emoji, on }`：在一条消息上贴一个表情，`on` 为 false 是撤掉，返回 {@link AppReacted}。智能体不会马上
 *   回应，下次说话时才知道。
 * - `POST /stop`：停下正在回的这一次。
 * - `GET /screens/<页>`：一页的内容，返回 {@link AppScreen}。有哪些页由 Bot 给出，从 {@link AppAgent.home} 进去。
 * - `POST /act` `{ id, act, values, page?, boot? }`：做一件页面或卡片上能做的事。`act` 照 {@link AppStep} 里给的
 *   原样带上，`values` 是对方填的或挑的，`page` 是正开着的那一页。`id` 由 App 生成：做完了返回 200 和
 *   {@link AppActed}；十几秒还没做完返回 202，App 过一会儿拿同一个 `id` 再问，断线以后也这样问，都不会重复做。
 *   再问时带上第一次发的时候的 {@link AppUpdate.boot}：Bot 在这之间重新启动过、又不认得这个 `id` 时，返回
 *   `unsure`（409），不知道做成没有，不会再做一遍。
 * - `GET /commands`：输入 `/` 时能列出的命令，返回 {@link AppCommands}。
 * - `GET /cards/<seq>`：一张网页卡片的内容，见 {@link AppCard.html}；不会变。
 * - `POST /voice` `{ who, ms }`：她要出声了，预计说这么多毫秒，0 是说完了；返回 `{ wait }`，0 是轮到了，否则是
 *   别处的她还要说多久，这时只出字。`who` 由 App 生成，每次打开换一个。
 * - `POST /speech` `{ seq, mood? }` 或者 `{ offer, mood? }`：把她说的一条，或者看着游戏想说的一句（见
 *   {@link AppRemark}）念出来，返回 {@link AppSpeech}；第一声出来了才返回，不想等了就断开。
 * - `POST /speech/ready`：她多半马上要念，先准备起来。
 * - `GET /sounds/<票>`：念的声音，WAV，边念边给，长度写的是最大。地址来自 {@link AppSpeech.src}，不用密钥，只能听
 *   一次，放久了就没有了。
 * - `POST /readings` `{ id, boot?, to: { kind, id }, text, take? }`：用她的 QQ 号和声音，把主人写的一段话发成语音，最多 200 字；
 *   `to` 是群（`group`）或者好友（`private`）和号码。`id` 由客户端生成，每点一次换一个，同一个只发一次。发出了返回
 *   200；十几秒还没好返回 202，拿同一个 `id` 和 {@link AppReading.boot} 再问。出错时 `unsure` 是不知道发出去没有，
 *   不能自动再发；别的都是没有发出。`take` 是试听过的一段：字和声音都没变就直接发它，没有了就重新合成，
 *   {@link AppReading.heard} 说明发的是哪一种。
 * - `POST /readings/ready` `{ take? }`：多半马上要念，先准备起来，不用等；返回 {@link AppReading}。`take` 还能用时不用准备。
 * - `POST /readings/preview` `{ id, boot?, text }`：把一段话念出来先听，不发到任何地方；等的办法和上面一样，返回
 *   {@link AppPreview}。
 * - `GET /readings/<take>`：试听的声音，WAV；十分钟后、换了更新的几段，或者服务端重新启动，就没有了。
 * - `POST /said` `{ lines: [{ side, text }] }`：对方点着和她说了几句自带的话（见 {@link AppTopic}），`side` 和
 *   {@link AppItem.side} 一样，智能体自己还不知道。
 * - `POST /moments` {@link AppMoment}：有件值得聊的事，说不说由智能体决定。对话里不显示；早上和深夜的一天只算一次。
 * - `POST /watch/looks` {@link AppWatched}：一起玩游戏时看到的一段，返回 {@link AppRemark}。
 * - `POST /watch/said` `{ offer }`：想说的那句说出口了，智能体才当作说过，对话里也才有。
 * - `POST /watch/marks` `{ offer, mark }`：对方标了那句话 `good` 或者 `bad`；`offer` 为 null 时 `mark` 是 `missed`，
 *   刚才该说话却没说。
 * - `POST /watch/end` `{ play }`：游戏关掉了，`play` 见 {@link AppWatched}。
 * - `POST /files`：上传，请求体是文件内容，`content-type` 是类型，`x-file-name` 是 URL 编码的文件名，返回
 *   201 `{ file }`。
 * - `POST /pieces/<编号>?at=&size=`：大文件分几次传，断了能接着传。编号由 App 生成；`at` 是这一段从第几个字节开始，和
 *   已经收到的重叠的部分跳过去，中间缺一段返回 `wrong_place`（409）；`size` 是整份多大。别的和 `POST /files` 一样，返回
 *   {@link AppPieces}。`GET /pieces/<编号>` 问收到哪里了。
 * - `GET /files/<id>`、`GET /files/<id>/preview`：原文件，和缩到适合手机看的图片；内容不会变。认得
 *   `Range`，一次要一段。
 * - `GET /takeover/pages?ask=`、`GET /takeover/stream?page=`、`POST /takeover/input` `{ page, inputs }`：接管 Bot 的浏览器，见
 *   `takeover-routes.ts`；画面和输入的写法见 `view/takeover.ts`。
 * - `GET /avatar`：{@link AppAgent.avatar} 是自己放的图片时在这里。
 * - `GET /portrait/<版本>/<文件>`：皮肤里的素材，地址由 {@link AppAgent} 给；换了皮肤版本就变，内容不会变。
 * - `GET /releases/<一段字>/<文件>`：客户端的安装包、清单和签名，不用密钥，地址由 {@link AppRelease} 给。认得 `Range`。
 * - `GET /groups/<群号>/avatar`：设置里列着的一个群的头像，由 Bot 向 QQ 要来转一手。
 *
 * 请求带 `Authorization: Bearer <密钥>`。没有加密的 `http` 地址上不带密钥，带通行证 `pass.<毫秒>.<签名>`：算法和
 * {@link AppVouched} 一样，内容是 `pass <毫秒>`，签的时刻起两小时内有效；时刻不对返回 `clock`（401）。地址都从服务的根
 * 开始写。出错时返回
 * `{ error: { code, message } }`，`message` 可以直接给人看：`unpaired`（401）是设备被断开了，要重新扫码；
 * `unsupported_version`（404）带着 `supported`，是服务认得的版本。
 */

/** 连上的结果。 */
export interface AppPaired {
    readonly device: { readonly id: string; readonly name: string };
    /** 这台设备的密钥，只给这一次；给浏览器的在 Cookie 里。 */
    readonly key?: string;
}

/** 还没连上的浏览器能怎么进来。 */
export interface AppEntry {
    /** 还没有人设置过：`open` 是谁打开都行的这一次，`link` 是要用设置链接；设置过了为 null。 */
    readonly setup: 'open' | 'link' | null;
    /** 能用密码登录。 */
    readonly password: boolean;
}

/** 申请连接以后等着。 */
export interface AppApplied {
    /** 凭它问结果、领密钥，不给人看。 */
    readonly ticket: string;
    /** 六位的配对码。 */
    readonly code: string;
    /** 写着配对码的二维码，SVG；已经连着的手机扫了就能批准。 */
    readonly qr: string;
    /** 什么时候过期（Unix 毫秒，服务端的钟）。 */
    readonly expiresAt: number;
}

/**
 * 服务端的证明：HMAC-SHA256，密钥是设备密钥的 SHA-256（十六进制小写的那串字），内容是 `server <nonce>`，写成十六进制。
 * 请求里 App 自己的证明算法一样，内容是 `device <nonce>`。
 */
export interface AppVouched {
    readonly proof: string;
}

/** 和局域网广播里写着的一样。 */
export interface AppAbout {
    /** 编号，见 {@link AppServer.id}。 */
    readonly id: string;
    /** 智能体的名字。 */
    readonly name: string;
}

/** 连着的是哪个服务端，现在从哪些地址能连到它。 */
export interface AppServer {
    /** 编号，和局域网广播里写着的一样，换了地址也不变。 */
    readonly id: string;
    /** 先试前面的。 */
    readonly addresses: readonly string[];
}

/** 服务端放着的客户端安装包。 */
export interface AppRelease {
    readonly version: string;
    /** 清单的地址，不用密钥；签名和安装包在它旁边。服务端重新启动就换一个。 */
    readonly manifest: string;
}

/**
 * 推送的一帧，也是第一次连上时的全部内容。没有的字段就是没有变化。
 *
 * App 按 `id` 换掉已有的、按 `seq` 插入新的。比本地最早的一条还早的不要收，否则中间会缺一段；往前翻时
 * 自然会拿到。
 */
export interface AppUpdate {
    /** 收下这一帧之后的位置，下次连接时带上。 */
    readonly cursor: string;
    /** Bot 这一次启动的编号，只在第一帧里有；`POST /act` 再问时要用。 */
    readonly boot?: string;
    /** Bot 那里现在的时刻，只在第一帧里有：两边的钟不一定一样，到期还有多久要照 Bot 的算。 */
    readonly clock?: number;
    /** 消息的 `seq` 是从哪里编起的，只在第一帧里有：Bot 换了数据库就换一个，以前记着的 `seq` 不能再用。 */
    readonly origin?: string;
    /** 第一帧里有，之后变了再给；App 存着，下次原来的地址连不上时试别的。 */
    readonly server?: AppServer;
    /** 服务端放着的客户端新版，第一帧里有，之后换了再给；没有时为 null。 */
    readonly release?: AppRelease | null;
    /** 本地存的对话接不上了，全部换成 `items`；`more` 是更早的还有没有。 */
    readonly reset?: { readonly more: boolean };
    /** 新的和有变化的消息，按 `seq` 从小到大。 */
    readonly items?: readonly AppItem[];
    readonly now?: AppNow;
    /** 刚发生的、会动的她要有反应的事；错过了不补，只有离开一会儿时做完的事回来还说。 */
    readonly happened?: readonly AppHappening[];
    /** 智能体要看一眼现在的游戏画面：正在一起玩的 App 马上交一段 `reason` 是 `asked` 的 {@link AppWatched}。 */
    readonly picture?: true;
    readonly agent?: AppAgent;
    /** 这些页的内容变了，写的是地址的第一段；App 正开着的那一页在里面时重新读一次。 */
    readonly changed?: readonly string[];
}

/** 往前翻的一页，按 `seq` 从小到大。 */
export interface AppPage {
    readonly items: readonly AppItem[];
    /** 更早的还有没有。 */
    readonly more: boolean;
}

/** 在更早的对话里找一段字。 */
export interface AppFound {
    /** 写着它的消息，从晚到早；不分大小写，只看画成文字的，卡片、图片和文件名不算。 */
    readonly seqs: readonly number[];
}

/** 一条消息最长多少个字。 */
export const MESSAGE_CHARS = 8_000;

/** 收下的一条消息。 */
export interface AppAccepted {
    /** 对话里不显示的为 null。 */
    readonly item: AppItem | null;
    /** 她有要回的，马上就开始；这时推送里的 {@link AppUpdate.now} 也许还没到。 */
    readonly busy: boolean;
}

/** 分几次传的一份到哪一步了：Bot 收到了多少字节，收齐了的是那个文件。 */
export type AppPieces = { readonly held: number } | { readonly file: AppFile };

/** App 看不见时要提醒对方的。 */
export interface AppNews {
    /** 智能体叫什么。 */
    readonly name: string;
    /** 对话到哪一条了，下次从这里往后问。 */
    readonly seq: number;
    /** 见 {@link AppUpdate.origin}；和问的时候带的不一样时，这里给的都是 App 没见过的。 */
    readonly origin: string;
    /** 对方还没看到的，从早到晚。 */
    readonly notices: readonly AppNotice[];
    /** 正在回话，或者有任务在做，多半一会儿还有。 */
    readonly busy: boolean;
    /** App 离开时还在送的消息，有的还没到这里。 */
    readonly arriving: boolean;
    /** 接下来到点一定会说的提醒，App 交给系统按时响；没写在里面的都取消。 */
    readonly reminders: readonly AppReminder[];
    /** 下一次可能有事的时间（毫秒）；没有安排时为 null。 */
    readonly next: number | null;
}

/** 要提醒的一句。 */
export interface AppNotice {
    readonly seq: number;
    readonly text: string;
    /** 是哪个提醒到点了：编号和时间；App 已经按时响过的不用再说。 */
    readonly due?: { readonly id: string; readonly at: number };
}

/** 接下来的一个提醒。 */
export interface AppReminder {
    readonly id: string;
    readonly title: string;
    /** 接下来的几次（毫秒），从早到晚。 */
    readonly times: readonly number[];
}

/** 智能体是谁、长什么样。安装包里带着打包那台电脑上的一份，和这里是同一版时不用再下载。 */
export interface AppAgent {
    readonly name: string;
    /** 没有时为 null。 */
    readonly avatar: AppAvatar | null;
    /** 她说话的气泡的颜色；没有时 App 用自己的。 */
    readonly bubble: { readonly light: AppBubble; readonly dark: AppBubble } | null;
    /** 回话时从输入框后面探出头来的她；没有时 App 只放一个星芒。 */
    readonly peek: AppPeek | null;
    /** 会动的她，盖在抠好的头像上；没有时头像不动。 */
    readonly portrait: AppPortrait | null;
    /** 点头像打开的那一页；任务、记忆、设置都从它进去。 */
    readonly home: string;
}

/** 头像图片，正方形。 */
export interface AppAvatar {
    /** 图片的地址，换了头像就变。 */
    readonly url: string;
    /**
     * 图片是不是抠好的：头像是底边居中、直径占三分之二的一个圆，头顶露在圆外。照圆的大小放大 1.5 倍、贴着
     * 底边摆，不要再裁。不是抠好的由 App 裁成圆。
     */
    readonly cutout: boolean;
}

/** 会动的她。 */
export interface AppPortrait {
    /** 动作文件，开头是 `FIG2`，格式见 App 的 `figure/data.rs`；画出来和抠好的头像一样大，叠在同一处。 */
    readonly figure: string;
    /** 站在桌面上的她的动作文件，电脑上的 App 才用；没有时为 null。 */
    readonly desktop: string | null;
    /**
     * 戴着配饰的静态图放在哪里，以 `/` 结尾；没有时为 null。每种搭配一张，和抠好的头像一样大，文件叫戴着的几件的名字，
     * 排好序用 `+` 连起来，例如 `墨镜+贝雷帽.png`。
     */
    readonly dressed: string | null;
    /** 什么时候做什么、说什么，内容是 {@link AppScript}。 */
    readonly script: string;
    /** 她站在桌面上时平时说的话，内容是 {@link AppLife}；没有时为 null。 */
    readonly life: string | null;
}

/**
 * 刚发生、她会有反应的事：
 *
 * - `take`：接下一件事，派出了任务或定了时；
 * - `agreed`、`declined`：对方回应了任务要的东西，或者没答应；
 * - `stopped`、`done`、`failed`：任务被停下、做成了、没做成；
 * - `due`：对方让她到点提醒的事到点了；
 * - `fresh`：清除了上下文，重新开始。
 */
export type AppHappening =
    | 'take'
    | 'agreed'
    | 'declined'
    | 'stopped'
    | 'done'
    | 'failed'
    | 'due'
    | 'fresh';

/**
 * 她在各个场合的样子和能说的话。场合除了 {@link AppHappening}，还有 App 自己看得出来的：`asking` 有事等对方
 * 回应、`thinking` 想得有点久、`listen` 安静了一阵后对方开始打字、`greet` 对方好一阵没来又来了、
 * `reconnected` 断开一阵之后又连上了。
 */
export interface AppScript {
    readonly looks: Readonly<Record<string, AppLook>>;
    readonly lines: Readonly<Record<string, readonly AppLine[]>>;
}

/** 脸上的表情和身上的动作，写的是动作文件里的名字，都可以没有。 */
export interface AppLook {
    readonly face?: string;
    readonly act?: string;
}

/** 她能说的一句话。自己写了样子的以它为准。 */
export interface AppLine extends AppLook {
    readonly text?: string;
    /** 配音的地址，从 {@link AppPortrait.script} 所在的地方算起。 */
    readonly voice?: string;
    /** 只在几点到几点说，写成 `HH:MM`，可以跨过半夜。 */
    readonly hours?: readonly [from: string, to: string];
}

/** 站在桌面上的她平时说什么。什么时候站着、睡觉、开口由 App 定，场合的名字见 App 的 `figure/life.ts`。 */
export interface AppLife {
    /** 各个场合的样子，场合见 {@link AppScript}。 */
    readonly looks: Readonly<Record<string, AppLook>>;
    readonly lines: Readonly<Record<string, readonly AppTold[]>>;
    readonly topics: readonly AppTopic[];
    /** 能戴的配饰，按戴在哪里分：`hat` 头上、`glasses` 眼镜；同一处只戴一件。 */
    readonly trinkets: Readonly<Record<string, readonly string[]>>;
}

/** 她在桌面上说的一句。`next` 是接着说的下一句，`choices` 是说完等对方选的话。 */
export interface AppTold extends AppLine {
    readonly next?: AppTold;
    readonly choices?: readonly AppChoice[];
}

/** 对方可以说的一句话，和她的几种回应。 */
export interface AppChoice {
    readonly text: string;
    readonly replies: readonly AppTold[];
}

/** 对方能点着和她说的话，一层层分好组：分组有 `topics`，具体的一句有 `replies`。 */
export interface AppTopic {
    readonly text: string;
    readonly topics?: readonly AppTopic[];
    readonly replies?: readonly AppTold[];
    /** 说了之后还要做的事：安静一阵子、躲起来；或者这是在说自己的心情，是高兴还是低落。 */
    readonly effect?: 'quiet' | 'hide' | 'mood' | 'happy' | 'down';
}

/** 念一句的结果。 */
export interface AppSpeech {
    /** 从哪里听；太长、带着代码和链接这类听不进去的，还有现在念不了的，为 null，只出字。 */
    readonly src: string | null;
}

/** 替主人念一段话，进行到哪里由状态码表示。 */
export interface AppReading {
    /** 这一次启动的编号，再问时带上：Bot 重新启动过就不会再发一遍。 */
    readonly boot: string;
    /** 发出了才有：发的就是试听过的那一段。 */
    readonly heard?: boolean;
}

/** 念出来给主人先听的一段。 */
export interface AppPreview {
    /** 同 {@link AppReading.boot}。 */
    readonly boot: string;
    /** 那一段的编号，只有这台设备能用；还没念好时为 null。 */
    readonly take: string | null;
}

/** 一种心情：她脸上的表情，也是念的语气。 */
export type AppMood =
    | 'calm'
    | 'happy'
    | 'laugh'
    | 'smug'
    | 'thinking'
    | 'suspicious'
    | 'surprised'
    | 'scared'
    | 'sad'
    | 'angry';

/** 一起玩游戏时看到的一段。 */
export interface AppWatched {
    /** 在玩什么。 */
    readonly subject: { readonly kind: 'game'; readonly name: string };
    /** 哪一次，由 App 生成；游戏关掉再打开换一个。 */
    readonly play: string;
    /** 从这一次开始算起（秒）。 */
    readonly start: number;
    readonly end: number;
    /**
     * 为什么在这里切开：一句台词刚显示完、突然的巨响、对方开口了、到了最长时间、游戏关掉了。
     */
    readonly reason: 'line' | 'burst' | 'asked' | 'length' | 'end';
    /** 屏幕上新出现的字，按先后。 */
    readonly texts: readonly string[];
    readonly picture: AppPicture | null;
    /** 对方点进输入框、开始打这句话时的画面；和现在差不多时为 null。 */
    readonly before: AppPicture | null;
}

/** 一张图，里面按先后拼着 `views` 个画面。 */
export interface AppPicture {
    readonly mime: 'image/jpeg' | 'image/png';
    readonly base64: string;
    readonly views: number;
}

/** 看完一段，她怎么样。 */
export interface AppRemark {
    /** 换成什么心情；不换时为 null。 */
    readonly mood: AppMood | null;
    /** 想说的一句，等游戏里有空当再说，等不到就算了；没有时为 null。 */
    readonly offer: { readonly id: string; readonly text: string } | null;
    /** 要告诉对方的问题，例如模型一直连不上。 */
    readonly problem: string | null;
}

/** 桌面上值得聊的事：早上第一次见到对方、凌晨两点多对方还在用电脑、对方点着说了自己的心情 `feeling`。 */
export type AppMoment =
    | { readonly kind: 'morning' | 'small-hours' }
    | { readonly kind: 'mood'; readonly feeling: string };

/** 气泡的颜色，写成 `#rrggbb`。 */
export interface AppBubble {
    readonly surface: string;
    readonly text: string;
    /** 边框。 */
    readonly line: string;
    /** 影子。 */
    readonly shade: string;
}

/** 从输入框后面探头的她，逐帧的图。长度是显示时的大小，和 App 排版用的单位一样。 */
export interface AppPeek {
    /** 图的地址：一格一帧，从左到右、从上到下，一行 `columns` 格，一共 `rows` 行。 */
    readonly sheet: string;
    readonly columns: number;
    readonly rows: number;
    /** 一格的宽和高。 */
    readonly size: readonly [width: number, height: number];
    /** 站着时露出多高，刚冒出来时露出多高。 */
    readonly shown: number;
    readonly ears: number;
    /** 扒着输入框的手：图、宽和高，每只手离左边多远。 */
    readonly paw: {
        readonly image: string;
        readonly size: readonly [width: number, height: number];
        readonly at: readonly number[];
    };
    /** 在想、动手做一件事、同一件事等久了、告别。 */
    readonly acts: Readonly<Record<'thinking' | 'working' | 'waiting' | 'bye', AppPeekAct>>;
}

/** 一个动作：依次放哪几格，每格多少毫秒。 */
export interface AppPeekAct {
    readonly ms: number;
    readonly play: readonly number[];
    /** 从第几帧到第几帧手不扒着边；一直扒着时为 null。 */
    readonly letGo: readonly [from: number, to: number] | null;
}

/** 眼下正在做的事。 */
export interface AppNow {
    /** 正在回话时在做什么，例如 `搜索「耳机」中…`；没在回话时为 null。 */
    readonly doing: string | null;
    /** 正在回话，但只是在想，没有动手做什么。 */
    readonly thinking: boolean;
    /** 正在进行的任务，新的在前。 */
    readonly tasks: readonly AppTask[];
}

/** 一个正在进行的任务。 */
export interface AppTask {
    readonly id: string;
    readonly title: string;
    /** 正在做哪一步；还不知道时为 null。 */
    readonly doing: string | null;
    /** 详情页，见 {@link AppScreen}。 */
    readonly page: string;
}

/** 对话里的一条。 */
export interface AppItem {
    /** 编号，不会变。从 App 发出的就是发送时带的 `id`，所以气泡不用换。 */
    readonly id: string;
    /** 先后顺序，也不会变。 */
    readonly seq: number;
    /** 时间（毫秒）。 */
    readonly at: number;
    /** 谁说的：对方、智能体，或者居中的一行。 */
    readonly side: 'mine' | 'theirs' | 'middle';
    /**
     * - `text`：文字和附件，两样至少有一样；智能体的文字是 Markdown；
     * - `voice`：语音，`files` 里是录音，`text` 是说的话；
     * - `sticker`：表情包，`files` 里是图片；
     * - `choice`：选项卡片，`text` 是问题，选项在 `choice` 里；
     * - `card`：要对方看或者操作的，见 {@link AppCard}；
     * - `reminder`：定时到点；
     * - `note`：系统提示。
     */
    readonly kind: 'text' | 'voice' | 'sticker' | 'choice' | 'card' | 'reminder' | 'note';
    readonly text: string;
    readonly files: readonly AppFile[];
    /** 从哪个聊天软件来，或者也发到了哪个；没有时为 null。 */
    readonly via: 'qq' | null;
    /**
     * 要提一句的状态，没有时为 null：她还没读到，命令正在执行，命令失败了，没能送到聊天软件。
     */
    readonly state: 'unread' | 'running' | 'failed' | 'undelivered' | null;
    readonly choice?: AppPick;
    readonly card?: AppCard;
    /** 回复的是哪一条。 */
    readonly quoted?: AppQuoted;
    /** 贴在上面的表情，按贴的先后。 */
    readonly reactions?: readonly AppReaction[];
    /** 她看着游戏说的，已经出过声了：不用再念，也不用提醒。 */
    readonly spoken?: true;
    /** 对方发的是一条命令，用等宽字写。 */
    readonly command?: true;
    /** 点开看的页，见 {@link AppScreen}；没有时不能点。 */
    readonly page?: string;
}

/** 被回复的一条。 */
export interface AppQuoted {
    readonly seq: number;
    readonly side: 'mine' | 'theirs';
    /** 说的是什么，没有 Markdown 的记号，长的只有开头；图片这类写成 `[图片]`。 */
    readonly text: string;
}

/** 贴着的一种表情。 */
export interface AppReaction {
    /** 一个 emoji；QQ 特有、没有对应 emoji 的写成 `[名字]`。 */
    readonly emoji: string;
    /** 谁贴的，按先后；`mine` 是用 App 的人自己，只有自己的能撤。 */
    readonly by: readonly { readonly side: 'mine' | 'theirs' | 'other'; readonly name: string }[];
}

/** 贴了或者撤掉表情以后的那条消息。 */
export interface AppReacted {
    readonly item: AppItem;
}

/** 能用的命令，按功能分。 */
export interface AppCommands {
    readonly features: readonly AppFeature[];
}

/** 一个功能和它的命令。 */
export interface AppFeature {
    readonly title: string;
    /** 入口命令的名字，例如 `异环`，别的命令都写在它后面；命令各自独立时为 null。 */
    readonly entry: string | null;
    /** 入口的短写，例如 `yh`；没有时为 null。 */
    readonly short: string | null;
    readonly commands: readonly AppCommand[];
}

/** 一条命令。 */
export interface AppCommand {
    /** 完整的名字，不带 `/`，例如 `异环 签到`。 */
    readonly name: string;
    /** 写法，例如 `/异环 配队 [角色]`；`<` 后面是必须填的，有它就不能选了马上发。 */
    readonly usage: string;
    readonly description: string;
}

/** 要对方看或者操作的内容：功能面板、任务要对方填的信息、HTML 页面。 */
export interface AppCard {
    /** 任务要对方做一件事，算她说的话；功能的面板；一张网页。 */
    readonly kind: 'ask' | 'panel' | 'page';
    /** 哪个功能，写在旁白框里；没有时省略。 */
    readonly from?: string;
    /** 没有时为空字符串。 */
    readonly title: string;
    readonly blocks: readonly AppBlock[];
    /** 回到上一页要做的事；没有上一页时省略。 */
    readonly back?: string;
    /** 等对方回应到什么时候（毫秒）；不在等时省略。 */
    readonly until?: number;
    /** 对方回应了什么，或者过期了；还没有结果时省略。 */
    readonly result?: string;
    /**
     * 网页卡片的内容，一份 HTML 源码的地址，直接显示在对话里，点了放大看。它是模型写的，App 要放在单独的网页视图里、不让它
     * 联网，见 Bot 的 `html-card.ts`。
     */
    readonly html?: string;
}

/** 一页的内容。 */
export interface AppScreen {
    readonly title: string;
    readonly blocks: readonly AppBlock[];
    /** 标题旁边能做的事。 */
    readonly steps?: readonly AppButton[];
    /** 写在标题那一行右边：这一页里的额度是什么时候查的，和再查一次。 */
    readonly refresh?: AppRefresh;
    /** 更早的内容在哪一页，拉到底时接着读；没有更早的时省略。 */
    readonly more?: string;
    /** 只在 {@link AppActed.next} 里有：它自己的地址，App 照这个地址打开，内容跟着变，没有这一页了就自己收起。 */
    readonly page?: string;
    /** 只在 {@link AppActed.next} 里有：打开这一页时，用系统的浏览器打开的网页。 */
    readonly outside?: string;
}

/** 做完一件事之后。 */
export interface AppActed {
    /** 对话里新的和有变化的消息：换过的卡片，回答选项时还有对方多说的那一句。 */
    readonly items?: readonly AppItem[];
    /** 正开着的那一页现在的样子；已经没有这一页了为 null，App 回到上一页。 */
    readonly screen?: AppScreen | null;
    /**
     * 还要对方决定的一页，App 接着打开。没写自己的地址的，在上面做完、又没有下一页时回到前一页；写了的见
     * {@link AppScreen.page}。
     */
    readonly next?: AppScreen;
}

/** 文字的语气；平常的省略。 */
export type AppTone = 'muted' | 'running' | 'good' | 'warn' | 'danger';

/** 品牌标志，SVG 的源码，里面的 `currentColor` 换成字的颜色。`dark` 是深色界面用的，省略时和浅色的一样。 */
export interface AppMark {
    readonly light: string;
    readonly dark?: string;
}

/** 盖在角上的一个词，例如 `已完成`。 */
export interface AppStamp {
    readonly text: string;
    readonly tone?: AppTone;
}

/** 一个数，图标说明它是什么，例如用量里的读、写和缓存。 */
export interface AppFigure {
    /** 图标的名字，见 Bot 的 `view/glyphs.ts`；不认识的写 `label`。 */
    readonly icon: string;
    /** 数，例如 `27.4k`、`99%`。 */
    readonly text: string;
    /** 叫什么，例如 `缓存`。 */
    readonly label: string;
    /** 一句说明，例如 `读的里面命中了多少`。 */
    readonly about: string;
}

/**
 * 几个数排成一组，放不下时整组换行。带着它的地方，原来的字里也写着同样的数，给不认识它的 App 看；认识的画 `beside` 和
 * `items`，不画原来的字。
 */
export interface AppFigures {
    /** 排在前面的小字。 */
    readonly beside: readonly string[];
    readonly items: readonly AppFigure[];
}

/**
 * 页面或卡片上的一块。App 不认识的种类不画，并提醒该更新了。
 *
 * - `head`：这一页说的是什么，`facts` 是时间、用量这些小字，`figures` 替下它；`id` 是编号，写前八位，点了复制整串；
 * - `cell`：一格，`title` 写在它上面。有 `icon` 的，标题写在格子里的一条标题栏上，前面画图标，名字见
 *   {@link AppTile.icon}；`page` 是整张列表在哪一页，点标题栏就去。`busy` 是有事正在做，最下面一条往前走的斜纹。标题写在
 *   格子上面的，`figures` 画在同一行的右边；
 * - `tiles`：并排的几格。`style`：`bar` 是首页最上面的一排图标，点了去那一页；`list` 是设置的分类，一行一个，图标后面
 *   写着名字和 `note`；省略时是平常的几格；
 * - `edits`：一件东西的几项，点了就地改，没有保存按钮，见 {@link AppEdit}；
 * - `meters`：套餐的几个窗口各还剩多少，画成几格电；
 * - `rows`：一行一件，像时刻表。`single` 是同时只展开一行，展开的内容和这一行的字对齐；`search` 是能按 `title` 和 `line` 检索，写着检索框里的提示；`grid` 是排成一格格的小图，
 *   只画 `picture`，名字停着才看得到；
 * - `text`：一段字，照原样画，里面的符号和网址都不当格式。`big` 是这一格最要紧的一句，用大字；`mark` 画在字的前面；
 *   `texts` 是挨着的几条，一条一段，`figures` 是一组数，都替下 `text`；`old` 是只给不认识 {@link AppFigures} 的 App 看的，认识的整块不画；
 * - `markdown`：带格式的字，只用在 Bot 自己写的内容和对方的记忆上，外来的字一律用 `text`；
 * - `say`：谁说的一句话，画成气泡，也照原样画；
 * - `code`：命令、代码这类照原样写的，`copy` 是给对方复制走的，例如兑换码；
 * - `files`：文件和图片；
 * - `choose`：先选一个，再出现它里面的内容，例如添加连接时选哪家服务。只在 App 里选，不告诉 Bot；
 * - `picture`：一张画好的图，例如二维码，`url` 可以是 `data:`；
 * - `link`：用浏览器打开的网页；
 * - `takeover`：打开接管窗口，看 Bot 浏览器的画面、替它操作，见 `takeover-routes.ts`；`ask` 是哪个请求，
 *   `act` 是操作完了。
 *
 * `head`、`text` 和格子标题旁边的 `figures`，点了说每个数是什么。
 *
 * `text`、`say`、`code` 的 `fold`：超过五行先只露开头，点了再展开。
 */
export type AppBlock =
    | {
          readonly kind: 'head';
          readonly title: string;
          readonly stamp?: AppStamp;
          readonly facts: readonly string[];
          readonly figures?: AppFigures;
          readonly id?: string;
      }
    | {
          readonly kind: 'cell';
          readonly title?: string;
          readonly stamp?: AppStamp;
          readonly blocks: readonly AppBlock[];
          readonly icon?: string;
          readonly page?: string;
          readonly busy?: true;
          readonly figures?: readonly AppFigure[];
      }
    | {
          readonly kind: 'tiles';
          readonly tiles: readonly AppTile[];
          readonly style?: 'bar' | 'list';
      }
    | {
          readonly kind: 'rows';
          readonly rows: readonly AppRow[];
          readonly search?: string;
          readonly grid?: true;
          readonly single?: true;
      }
    | { readonly kind: 'edits'; readonly fields: readonly AppEdit[] }
    | { readonly kind: 'meters'; readonly windows: readonly AppMeter[] }
    | {
          readonly kind: 'text';
          readonly text: string;
          readonly texts?: readonly string[];
          readonly tone?: AppTone;
          readonly big?: true;
          readonly fold?: true;
          readonly mark?: AppMark;
          readonly figures?: AppFigures;
          readonly old?: true;
      }
    | { readonly kind: 'markdown'; readonly text: string }
    | {
          readonly kind: 'say';
          readonly side: 'mine' | 'theirs';
          readonly text: string;
          readonly tone?: AppTone;
          readonly fold?: true;
      }
    | {
          readonly kind: 'code';
          readonly text: string;
          readonly copy?: true;
          readonly note?: string;
          readonly fold?: true;
      }
    | { readonly kind: 'files'; readonly files: readonly AppFile[] }
    | {
          readonly kind: 'choose';
          readonly label: string;
          readonly choices: readonly AppVariant[];
      }
    | {
          readonly kind: 'picture';
          readonly url: string;
          readonly width: number;
          readonly height: number;
      }
    | { readonly kind: 'link'; readonly label: string; readonly url: string }
    | {
          readonly kind: 'takeover';
          readonly label: string;
          readonly ask: string;
          readonly act: string;
      }
    | AppStep;

/** 选了才出现内容的一项。 */
export interface AppVariant {
    /** 在这几项里不重复。 */
    readonly label: string;
    /** 同 {@link AppRow.mark} 和 {@link AppRow.icon}。 */
    readonly mark?: AppMark;
    readonly icon?: string;
    readonly blocks: readonly AppBlock[];
}

/** 一件事做到哪里了：等对方回应、正在做、停下了、没做成、做完了。 */
export type AppProgress = 'waiting' | 'running' | 'stopped' | 'failed' | 'done';

/** 并排的一格。 */
export interface AppTile {
    readonly title: string;
    /** 点了去哪一页；为空字符串时点不开。 */
    readonly page: string;
    /** 图标的名字，见 App 的 `ui/ink-icons.ts`；不认识的不画。 */
    readonly icon: string;
    /** 最要紧的一句，用大字。 */
    readonly big?: string;
    readonly lines: readonly string[];
    readonly note?: string;
    /** 一排小方格，`on` 的涂上颜色，例如每周的哪几天。 */
    readonly marks?: readonly { readonly label: string; readonly on: boolean }[];
    /** 一天里的哪一段、哪几个时候，画成一条，都从 0 到 1，例如每两小时一次的定时。 */
    readonly hours?: {
        readonly from: number;
        readonly to: number;
        readonly ticks: readonly number[];
    };
}

/** 一个模型连接还剩多少、用了多少。数都写好了，App 只管排。 */
export interface AppQuota {
    /** 账户余额、套餐里剩得最少的那个窗口、这个月的用量。 */
    readonly kind: 'balance' | 'plan' | 'used';
    /** 例如 `¥7.23`、`62%`；还没查到过、或者是用量时为空。 */
    readonly text: string;
    /** 套餐还剩百分之几。 */
    readonly left?: number;
    /** 这个月读了、写了多少，例如 `1.1M`。 */
    readonly used?: { readonly read: string; readonly wrote: string };
    /** 快用完了。 */
    readonly low?: true;
    /**
     * 用完了、没查到、被限流、密钥无效。`at` 依次是什么时候重置、写着的数是什么时候的、什么时候能再查；不知道时省略。
     */
    readonly state?: 'spent' | 'failed' | 'limited' | 'invalid';
    readonly at?: string;
    /** 正在查，写着的还是上次的。 */
    readonly busy?: true;
}

/** 套餐的一个窗口。 */
export interface AppMeter {
    /** 例如 `5h`、`周`、`月`。 */
    readonly label: string;
    /** 还剩百分之几。 */
    readonly left: number;
    readonly low?: true;
    /** 什么时候重置；不知道时省略。 */
    readonly resets?: string;
}

/** 再查一次。 */
export interface AppRefresh {
    /** 写着的数是什么时候的，例如 `19:05`；还没查到过时为空。 */
    readonly at: string;
    readonly act: string;
    /** 最早什么时候能再查（Unix 毫秒，服务端的钟）。 */
    readonly readyAt: number;
    /** 正在查。 */
    readonly busy?: true;
}

/**
 * 就地改的一项。点了变成输入框，失焦或者回车时有改动才做 `act`，带上的是新的内容；Esc 还原。没改成时原来的还在，错误码
 * 是 `invalid_key` 的是密钥无效，别的都不能说成无效。
 */
export interface AppEdit {
    /** 在这几项里不重复。 */
    readonly label: string;
    /** 现在的内容；密钥不写在这里。 */
    readonly text?: string;
    /** 省略时只能看。 */
    readonly act?: string;
    /** 是密钥：平时写成圆点和末四位，不能露出末四位的、没填的不写 `tail`。空着失焦就是不改。 */
    readonly secret?: { readonly filled: boolean; readonly tail?: string };
    /** 刚换过，做这件事就换回去；过了时候就没有了。 */
    readonly undo?: string;
    /** 右端的下拉，挑一个就做，带上的是挑中的 `value`。 */
    readonly format?: {
        readonly label: string;
        readonly act: string;
        readonly options: readonly AppOption[];
        readonly picked: string;
    };
    /** 右端打开的网页：`bill` 只画图标，别的写着字。 */
    readonly links?: readonly {
        readonly label: string;
        readonly url: string;
        readonly icon?: 'bill';
    }[];
    /** 右端的图标，点一下变成 `word`，再点才做，失焦变回来。 */
    readonly remove?: {
        readonly act: string;
        readonly label: string;
        readonly word: string;
        readonly icon: 'trash' | 'leave';
    };
}

/** 一行。 */
export interface AppRow {
    /** 编号，在这一串里不重复。 */
    readonly id: string;
    /** 排在最前面的时刻，和它是哪天。 */
    readonly time?: string;
    readonly day?: string;
    /** 做到哪里了，画在最前面。 */
    readonly progress?: AppProgress;
    /** 排在前面的大概什么时候，例如 `明早`；`near` 是离得多近，从 0 到 1，画成一个装了多少的圆点，几行之间连成一串。 */
    readonly when?: string;
    readonly near?: number;
    /** 图标的名字，见 Bot 的 `view/glyphs.ts` 和 {@link AppTile.icon}；不认识的不画。 */
    readonly icon?: string;
    /** 图片的地址，画成一个小方块；`round` 时是圆的头像，没读到时写着 `title` 的第一个字。 */
    readonly picture?: string;
    readonly round?: true;
    readonly title: string;
    /** 有它时不画 `title`，每一条各占一行全部写出来，行尾的和第一行对齐；例如她一次说的几句话。 */
    readonly texts?: readonly string[];
    /** `title` 是命令或代码。 */
    readonly code?: true;
    /** 下面的一行小字，`figures` 替下它。 */
    readonly line?: string;
    readonly figures?: AppFigures;
    /** 行尾的几个字。 */
    readonly note?: string;
    /** 行尾写着的额度或者用量，和 `note` 不会同时有。 */
    readonly quota?: AppQuota;
    /** `title` 是几条合起来的，写着有几条，例如 `5 条`：画成小标签排在 `note` 前面；展开以后 `title` 还是一行。 */
    readonly count?: string;
    readonly tone?: AppTone;
    /** 点开看的页。 */
    readonly page?: string;
    /** `page` 就在这一行下面展开，不另开一页，那一页的 `head` 只留小字；`open` 是一开始就展开着。 */
    readonly fold?: 'shut' | 'open';
    /** 展开的是用来添加一项的，例如 `添加连接`：前面画一个加号，里面做成了或者取消就合上。和 `fold` 一起用。 */
    readonly adds?: true;
    /** 这一行也在哪张列表里：点了打开那张列表，在里面展开同一个 `id` 的那一行，不开 `page`。 */
    readonly within?: string;
    /** 没有 `page` 时，点了做这件事，例如 `添加设备`；前面画一个加号。 */
    readonly act?: string;
    /** 品牌标志，画在图标的位置，有它时不画 `icon`。 */
    readonly mark?: AppMark;
    /** 没有 `page` 时，点了在这一行上列出几项，挑一个就做：带上的是挑中的 `value`。 */
    readonly menu?: {
        readonly act: string;
        readonly options: readonly AppOption[];
        readonly picked: string;
    };
}

/** 能点的一个按钮：运行 `act`，或者就地打开 `open` 里的内容。 */
export interface AppButton {
    readonly label: string;
    readonly act?: string;
    readonly open?: readonly AppBlock[];
    /**
     * `main` 是这里最要紧的；`danger` 是做了就回不来的；`quiet` 是不想做时退出去的，只写字；`brand` 照品牌规定的样子画，
     * 浅色界面黑底，深色界面白底。
     */
    readonly tone?: 'main' | 'danger' | 'quiet' | 'brand';
    /**
     * 只用在 {@link AppScreen.steps} 里：紧跟标题画这个图标，`label` 是提示和读屏念的。`edit` 是改这一页：`open` 里的
     * 一张表单就地换掉内容，交上去和不改了都在标题旁边。
     */
    readonly icon?: 'edit' | 'pause' | 'play';
    /** 画在字的前面，只用在 `brand` 上。 */
    readonly mark?: AppMark;
    /** 点了会怎样，鼠标停着时才看得到。 */
    readonly note?: string;
    /** 先问一句再做，例如 `删除「早报」？`。 */
    readonly confirm?: string;
    /** 回到对话里，光标放进输入框；没有 `act`。 */
    readonly chat?: true;
    /** 开关：现在开着还是关着。`act` 里写明了点了以后是哪一边，重复做结果一样。 */
    readonly on?: boolean;
}

/** 哪一处用哪个模型。 */
export interface AppModelUse {
    readonly name: string;
    /** 换的时候运行它，带上的是挑中的 `value`；不单独选时是空的。 */
    readonly act: string;
    /** 现在用着的，不单独选时为空；`label` 是它的名字。 */
    readonly picked: string;
    readonly label: string;
    /** 可以不单独选，这几个字说的是那时怎么办，例如 `跟随主模型`。 */
    readonly none?: string;
    /** 先列出来的几个，是 {@link AppModels.options} 里的 `value`。 */
    readonly short: readonly string[];
    /** 现在用不了的原因。 */
    readonly problem?: string;
    /** 正用着的模型能选的思考挡位；换的时候运行 `act`，带上的是挑中的那一档。 */
    readonly effort?: {
        readonly act: string;
        readonly options: readonly string[];
        readonly picked: string;
    };
}

/** 各处用哪个模型，首页上画在她的名字旁边：平时只写着第一处的，点了弹出菜单，都在里面挑。 */
export interface AppModels {
    readonly kind: 'models';
    /** 第一处是主模型。 */
    readonly uses: readonly AppModelUse[];
    /** 全部能用的模型。 */
    readonly options: readonly AppOption[];
    /** 同 {@link AppPick.marks} 和 {@link AppPick.typed}。 */
    readonly marks: Readonly<Record<string, AppMark>>;
    readonly typed: readonly { readonly group: string; readonly value: string }[];
    /** 正在用着的套餐，和看用量的网址。 */
    readonly plan?: { readonly text: string; readonly label: string; readonly url: string };
    /** 主模型那个连接的额度：`quota` 也写在模型名下面，其余的写在菜单里。没有数时省略。 */
    readonly quota?: {
        readonly now: AppQuota;
        /** 套餐的几个窗口。 */
        readonly meters?: readonly AppMeter[];
        readonly refresh?: AppRefresh;
        /** 看账单的网页。 */
        readonly bill?: { readonly label: string; readonly url: string };
    };
    /** 全部连接的额度在哪一页；旧的服务端没有。 */
    readonly quotas?: { readonly label: string; readonly page: string };
    /** 一个能用的模型都没有时，点了去这一页。 */
    readonly add: { readonly label: string; readonly page: string };
}

/** 可以挑的一项。 */
export interface AppOption {
    readonly value: string;
    readonly label: string;
    readonly note?: string;
    /** 属于哪一组，同一组的挨着放；检索时组名也算。 */
    readonly group?: string;
    /** 前面画 {@link AppPick.marks} 里的哪个标志。 */
    readonly mark?: string;
}

/** 挑一个，`multiple` 时挑几个再确定；带上的是挑中的 `value`。 */
export interface AppPick {
    readonly kind: 'pick';
    readonly label: string;
    readonly act: string;
    /**
     * 选项怎么排：`menu` 平时只写着现在是哪个，点了才列出来；`chips` 横着排开；`bubbles` 一行一个、一样宽；`list`
     * 一个框里的列表。
     */
    readonly style: 'menu' | 'chips' | 'bubbles' | 'list';
    readonly multiple?: true;
    readonly options: readonly AppOption[];
    readonly picked: readonly string[];
    /** 选项列不全的几组：检索框里写了什么，就能直接当名字用。带上的是 `value` 和写的那几个字，中间一个换行。 */
    readonly typed?: readonly { readonly group: string; readonly value: string }[];
    /** 选项前面的品牌标志，好几项用同一个时只写一份。 */
    readonly marks?: Readonly<Record<string, AppMark>>;
    /** 已经定了，不能再挑：挑中的标出来，其余的淡下去。 */
    readonly locked?: true;
}

/** 要填的一项。 */
export interface AppInput {
    readonly label: string;
    /**
     * `number` 只能是数字；`code` 是验证码；`password` 不显示写了什么；`long` 能写好几行；`picture` 从手机里选一张图，
     * 先上传，填的是文件的编号。
     */
    readonly kind: 'text' | 'number' | 'phone' | 'code' | 'password' | 'long' | 'picture';
    /** 一开始就写着的。 */
    readonly value?: string;
    /** 空着时的提示。 */
    readonly hint?: string;
    /** 名字旁边的小字，写了内容也一直看得到。 */
    readonly note?: string;
    /** 可以不填。 */
    readonly optional?: true;
    /**
     * 只用在 `picture` 上，而且表单里只有这一项：一次能选好几张，选好就开始，每张各做一次 `act`，没做成的各说各的原因。
     */
    readonly several?: true;
    /** 填的东西也写在一张二维码里：手机上旁边多一个扫码的按钮，扫到的整段文字就是填的，扫完直接交。 */
    readonly scan?: true;
}

/**
 * 能做的事：
 *
 * - `buttons`：一排按钮和开关；
 * - `pick`：挑一个或者几个，见 {@link AppPick}；
 * - `form`：填好再做，依次带上每一项。
 */
export type AppStep =
    | {
          readonly kind: 'buttons';
          readonly buttons: readonly AppButton[];
      }
    | AppPick
    | AppModels
    | {
          readonly kind: 'form';
          readonly label: string;
          readonly act: string;
          readonly fields: readonly AppInput[];
          /**
           * 改的是同一份东西的都一样；`act` 里带着版本，每改一次就变。有它时，填到一半的按它留着，原来的内容变了也接着填，
           * 照填的时候那个 `act` 交，变没变由 Bot 核对。没有时按 `act` 留着，原来的内容变了就不留。
           */
          readonly keep?: string;
          /** 里面写着的是对方填的，还没存上：没有再动也留着。 */
          readonly unsaved?: true;
      };

/** 一个文件。 */
export interface AppFile {
    readonly id: string;
    readonly name: string;
    readonly mime: string;
    /** 字节数。 */
    readonly size: number;
    /** 原文件的地址。 */
    readonly url: string;
    /** 图片缩小后的地址和尺寸，尺寸让列表在图片到之前就排好；不是图片时没有。 */
    readonly preview?: { readonly url: string; readonly width: number; readonly height: number };
}
