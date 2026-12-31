/** 会动的她，由 `lilith-native` 在单独的线程里画。手机画不了时什么都不画，所以要叠在静态图上面。 */
import { gpuView } from 'nsh';
import type { AppLook } from '../../../src/host/app/contract';

/** 属性和事件的意思见 `figure/mod.rs`。 */
export const Figure = gpuView<
    {
        src: string;
        mood: string;
        react: AppLook | null;
        look: readonly [number, number] | null;
        talking: boolean;
        trinkets: readonly string[];
        playing: boolean;
        faded: boolean;
    },
    { ready: null; failed: { message: string } }
>('lilith/figure', {
    props: ['src', 'mood', 'react', 'look', 'talking', 'trinkets', 'playing', 'faded'],
    events: ['ready', 'failed'],
});
