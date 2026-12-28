/** 扫一张二维码，认出来就关掉这一页，把里面的字交回去。 */
import { platform, View } from 'nsh';
import { NavPage } from 'nsh/base';
import { closePages, type ScanRoute } from '../routes';
import { Scanner } from '../ui/scanner';
import { UPRIGHT } from './frame';

export function ScanPage(props: { route: ScanRoute }) {
    /** 相机会一直认出同一个，只交一次。 */
    let done = false;
    const found = (text: string) => {
        if (done) return;
        done = true;
        closePages(props.route);
        props.route.found(text);
    };
    return (
        <NavPage title="扫描二维码" headerVisible={!platform.desktop} ios={UPRIGHT}>
            <View class="flex-1 bg-card">
                <Scanner onCode={found} />
            </View>
        </NavPage>
    );
}
