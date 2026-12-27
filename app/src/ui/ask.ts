/** 做之前先问一句，用系统的确认框。 */
import { AlertDialog } from 'nsh/base';
import type { AppButton } from '../../../src/host/app/contract';

/**
 * @param title - 问什么。
 * @param yes - 答应的按钮，回不来的标成 `danger`。
 * @param description - 要对方知道的，写在问题下面。
 * @returns 答应了为 true。
 */
export async function ask(
    title: string,
    yes: { readonly label: string; readonly danger?: boolean },
    description?: string,
): Promise<boolean> {
    const { action } = await AlertDialog.show({
        title,
        description,
        actions: [
            { id: 'no', label: '取消', role: 'cancel' },
            { id: 'yes', label: yes.label, role: yes.danger ? 'destructive' : 'default' },
        ],
    });
    return action === 'yes';
}

/** Bot 要求先问的一步，见约定的 `AppButton.confirm`；不用问的直接答应。 */
export async function sure({ label, tone, confirm }: AppButton): Promise<boolean> {
    // 这一步自己可能就叫“取消”，不能和不做的那个按钮一样
    return !confirm || ask(confirm, { label: `确认${label}`, danger: tone === 'danger' });
}
