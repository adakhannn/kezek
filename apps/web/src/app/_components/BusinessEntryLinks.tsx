'use client';

import { clsx } from 'clsx';
import { Store, UserPlus } from 'lucide-react';

import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';

/** Where the two applications live; the owner of a listed business is asked on both pages. */
export const BUSINESS_APPLY_HREF = '/business/apply';
export const STAFF_APPLY_HREF = '/business/staff-apply';

type BusinessEntryLinksProps = {
    /** «menuitem» inside the desktop account menu. */
    role?: 'menuitem';
    /** Close the surrounding menu. */
    onNavigate?: () => void;
    className?: string;
};

/**
 * «Подключить бизнес» and «Стать сотрудником»: the same two rows, words and icons wherever somebody
 * may look for them (Home, the header menu, the sign-in page, the cabinet profile). Quiet rows, so a
 * client who came to book is not distracted.
 */
export function BusinessEntryLinks({ role, onNavigate, className }: BusinessEntryLinksProps) {
    const { t } = useLanguage();
    const entries = [
        { href: BUSINESS_APPLY_HREF, Icon: Store, title: t('cabinet.forBusiness.connect', 'Подключить бизнес'), hint: t('cabinet.forBusiness.connectHint') },
        { href: STAFF_APPLY_HREF, Icon: UserPlus, title: t('cabinet.forBusiness.join', 'Стать сотрудником'), hint: t('cabinet.forBusiness.joinHint') },
    ];
    return (
        <ul role={role ? 'none' : undefined} className={clsx('space-y-1', className)}>
            {entries.map(({ href, Icon, title, hint }) => (
                <li key={href} role={role ? 'none' : undefined}>
                    <Link
                        href={href}
                        role={role}
                        aria-label={title}
                        onClick={onNavigate}
                        className="kz-select flex min-h-14 items-center gap-3 rounded-[var(--radius-control)] px-3 py-2 hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                    >
                        <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} />
                        <span className="min-w-0">
                            <span className="block text-[15px] font-medium text-[var(--text-primary)]">{title}</span>
                            <span className="block text-[13px] leading-[18px] text-[var(--text-secondary)]">{hint}</span>
                        </span>
                    </Link>
                </li>
            ))}
        </ul>
    );
}
