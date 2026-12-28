/** 网页上由浏览器做的事。 */
export function createHost() {
    const able = {
        'page.visit': () => {
            const [, page = null] = /\/(pair|setup|approve)$/.exec(location.pathname) ?? [];
            return {
                origin: location.origin,
                // 没连着的浏览器，服务端在页面里写着
                paired: !document.querySelector('meta[name="unpaired"]'),
                page,
                code: (page && location.hash.slice(1).split('&')[0]) || null,
                agent: navigator.userAgent,
            };
        },
        'page.leave': ({ url }) => {
            location.href = url;
            return null;
        },
        'file.save': ({ url, name }) => {
            const link = document.createElement('a');
            link.href = url;
            link.download = name;
            link.click();
            return null;
        },
    };
    return {
        async call(name, args) {
            if (!Object.hasOwn(able, name)) throw new Error(`没有 ${name}`);
            return able[name](args);
        },
    };
}
