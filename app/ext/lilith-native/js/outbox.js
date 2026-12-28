/**
 * 网页上还没送出去的附件：存在浏览器的数据库里，刷新、关掉网页再打开都还在。存不了时（例如无痕窗口）只在内存里，
 * 这次照样能送。
 */

const STORE = 'outbox';
/** 打开着的，按编号：内容，和在这个网页里看它的地址。 */
const held = new Map();
/** 正在送的，按编号。 */
const going = new Map();
let opening;

const answer = (request) =>
    new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });

function store(mode) {
    opening ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('lilith', 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    return opening.then((db) => db.transaction(STORE, mode).objectStore(STORE));
}

function hold(key, blob) {
    const src = URL.createObjectURL(blob);
    held.set(key, { blob, src });
    return src;
}

const complain = (error) => console.warn(`附件没存进浏览器：${error}`);

/** 收下一个，返回看它的地址。 */
export async function keep(key, content, mime) {
    // 传进来的是运行库内存里的一段，拷出来才归自己
    const blob = new Blob([content.slice()], { type: mime });
    try {
        await answer((await store('readwrite')).put(blob, key));
    } catch (error) {
        complain(error);
    }
    return hold(key, blob);
}

export const kept = (key) => held.get(key)?.src;

/** 不要了。 */
export function discard(keys) {
    for (const key of keys) {
        const one = held.get(key);
        if (one) URL.revokeObjectURL(one.src);
        held.delete(key);
    }
    forget(keys);
}

/** 送到了：不再存着，这一次打开的网页里还看得到。 */
export function sent(key) {
    const src = kept(key);
    held.delete(key);
    forget([key]);
    return src;
}

function forget(keys) {
    store('readwrite')
        .then((all) => Promise.all(keys.map((key) => answer(all.delete(key)))))
        .catch(complain);
}

/** 只留下这几个，上次存着的读回来。 */
export async function tidy(keys) {
    discard([...held.keys()].filter((key) => !keys.includes(key)));
    try {
        const saved = await answer((await store('readonly')).getAllKeys());
        forget(saved.filter((key) => !keys.includes(key)));
        for (const key of keys) {
            if (held.has(key) || !saved.includes(key)) continue;
            hold(key, await answer((await store('readonly')).get(key)));
        }
    } catch (error) {
        complain(error);
    }
}

/**
 * 送一段内容，`body` 没给时送编号 `key` 的附件。
 *
 * @returns 回答的状态和内容；附件不在了时为 null。
 */
export function send(key, url, headers, body) {
    const content = body ?? held.get(key)?.blob;
    if (content === undefined) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
        // `fetch` 说不出送了多少
        const request = new XMLHttpRequest();
        const one = { request, passed: 0 };
        going.set(key, one);
        request.upload.onprogress = ({ loaded }) => (one.passed = loaded);
        request.onload = () => resolve([request.status, request.responseText]);
        request.onerror = () => reject(new Error('连不上'));
        request.onabort = () => reject(new Error('不传了'));
        request.onloadend = () => going.get(key) === one && going.delete(key);
        request.open('POST', url);
        for (const [name, value] of headers) request.setRequestHeader(name, value);
        request.send(content);
    });
}

export const passed = (key) => going.get(key)?.passed ?? 0;
export const stop = (key) => going.get(key)?.request.abort();
