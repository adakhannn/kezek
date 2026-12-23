import { isUuid } from '@shared-client/validation';

/**
 * Where to be after the owner switches the business. The ids in the address belong to the previous one:
 * a master, a branch or an invoice is "not found" in another business, so its page gives way to the list.
 */
export function addressAfterBusinessSwitch(pathname: string): string {
    const parts = pathname.split('/');
    const record = parts.findIndex(isUuid);
    if (record < 0) return pathname;
    const section = parts.slice(0, record).join('/');
    // Invoices have no page of their own: they are listed with the plan.
    return section === '/dashboard/billing/invoices' ? '/dashboard/billing' : section;
}
