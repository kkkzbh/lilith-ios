/** 认得出的系统，从浏览器自报的信息里找；iPad 和安卓也会写着 Mac、Linux，所以要排在前面。 */
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/HarmonyOS|OpenHarmony/, '鸿蒙'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'Mac'],
    [/Linux/, 'Linux'],
];
/** 认得出的浏览器；多数浏览器都写着 Chrome 和 Safari，所以它们排在最后。 */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
    [/HuaweiBrowser/, '华为浏览器'],
    [/Edg/, 'Edge'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
];

/**
 * 给这台设备起的名字，对方可以改。
 *
 * @param agent - 浏览器自报的信息，`navigator.userAgent`。
 * @returns 例如 `iPhone · Safari`；认不出时为空字符串。
 */
export function suggestName(agent: string): string {
    const find = (known: typeof SYSTEMS) => known.find(([pattern]) => pattern.test(agent))?.[1];
    return [find(SYSTEMS), find(BROWSERS)].filter(Boolean).join(' · ');
}
