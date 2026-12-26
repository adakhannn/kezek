import { readablePhone } from '@shared-client/phoneInput';

import { phoneHref, whatsAppHref } from '@/lib/businessContacts';

const linkClass = 'font-medium text-[var(--accent-text)] underline underline-offset-2';

/** An applicant's number the administrator calls or writes to in one tap. */
export function AdminPhoneLinks({ phone }: { phone: string | null }) {
    if (!phone) return <>—</>;
    return (
        <>
            <a href={phoneHref(phone)} className={linkClass}>{readablePhone(phone)}</a>
            {' · '}
            <a href={whatsAppHref(phone)} target="_blank" rel="noreferrer" className={linkClass}>WhatsApp</a>
        </>
    );
}
