/** 改 Bot 的地址：Bot 搬了家，或者换一条路连它。填好以后带着原来的密钥去问，通了才换。 */
import { Scroll, untracked, View } from 'nsh';
import type { AppBlock } from '../../../src/host/app/contract';
import { type BlockHost, Blocks } from '../blocks/blocks';
import { account } from '../bot/account';
import { readAddress } from '../bot/client';
import { join, move } from '../bot/joining';
import { type AddressRoute, closePages, openPages } from '../routes';
import type { Sheet } from './sheet';

export function addressSheet(route: AddressRoute): Sheet {
    const blocks: readonly AppBlock[] = [
        {
            kind: 'cell',
            title: '服务器地址',
            blocks: [
                {
                    kind: 'form',
                    label: '连接',
                    act: 'move',
                    fields: [{ label: '地址', kind: 'text', value: untracked(account)!.base }],
                },
            ],
        },
    ];
    const host: BlockHost = {
        async act(_, [text]) {
            const address = readAddress(text!);
            // 二维码里的是新的授权，不用原来的密钥
            const why = await (address.code === null ? move(address.base) : join(address));
            if (why) throw new Error(why.text);
            closePages(...openPages().filter((one) => one === route));
            return true;
        },
        open() {},
        go() {},
    };
    return {
        title: () => '更改服务器地址',
        steps: () => [],
        host,
        body: (
            <Scroll style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
                <View class="w-full max-w-[640px] self-center px-4 pt-2">
                    <Blocks blocks={() => blocks} host={host} />
                </View>
            </Scroll>
        ),
    };
}
