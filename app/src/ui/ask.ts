/** 做之前先问一句，或者说一件事，用系统的确认框。 */
import { AlertDialog } from 'nsh/base';
import type { AppButton } from '../../../src/host/app/contract';

/**
 * @param title - 问什么。
 * @param yes - 答应的按钮，回不来的标成 `danger`。
 * @param description - 要对方知道的，写在问题下面。
 * @param no - 不做的按钮。
 * @returns 答应了为 true。
 */
export async function ask(
    title: string,
    yes: { readonly label: string; readonly danger?: boolean },
    description?: string,
    no = '取消',
): Promise<boolean> {
    const { action } = await AlertDialog.show({
        title,
        description,
        actions: [
            { id: 'no', label: no, role: 'cancel' },
            { id: 'yes', label: yes.label, role: yes.danger ? 'destructive' : 'default' },
        ],
    });
    return action === 'yes';
}

/** 说一件事，看过按“好”或者 Esc 就关掉。 */
export async function tell(title: string, description?: string): Promise<void> {
    const actions = [{ id: 'ok', label: '好' }];
    await AlertDialog.show({ title, description, actions, closeOnEscape: true });
}

/** Bot 要求先问的一步，见约定的 `AppButton.confirm`；不用问的直接答应。 */
export async function sure({ label, tone, confirm }: AppButton): Promise<boolean> {
    if (!confirm) return true;
    // 这一步自己就叫“取消”时，两个按钮不能看着都像取消
    const no = label.startsWith('取消') ? '先不' : undefined;
    return ask(confirm, { label: `确认${label}`, danger: tone === 'danger' }, undefined, no);
}
