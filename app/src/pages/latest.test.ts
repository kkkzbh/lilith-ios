import { expect, test } from 'nsh/test';
import { latestOnly } from './latest';

test('管着一个的时候又来几个，完了只管最新的', async () => {
    const handled: string[] = [];
    let done = () => {};
    const come = latestOnly((one) => {
        handled.push(one);
        return new Promise((resolve) => (done = resolve));
    });
    const finish = async () => {
        done();
        await new Promise((resolve) => setTimeout(resolve));
    };
    come('甲');
    // 同一个又点了一下，不用再管一遍
    come('甲');
    expect(handled).toEqual(['甲']);
    come('乙');
    come('丙');
    await finish();
    expect(handled).toEqual(['甲', '丙']);
    await finish();
    come('甲');
    expect(handled).toEqual(['甲', '丙', '甲']);
    // 换了主意，又点回正管着的这个
    come('乙');
    come('甲');
    await finish();
    expect(handled).toHaveLength(3);
});
