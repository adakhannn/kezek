'use client';

import { launchPlan } from '@shared-client/launchSteps';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { launchStepText } from './home/launchTexts';
import { isLaunching, setLaunching } from './launchMode';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { LaunchChecklist } from '@/lib/launchChecklist';
import { PAGES_CHANGED_EVENT, type PagesChange } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

const HOME = '/dashboard';
/** Ticks of a list are saved one by one: the last of them asks. */
const SETTLE_MS = 700;

type Notice = { checklist: LaunchChecklist; added: PagesChange['added'] };

async function readChecklist(bizId: string): Promise<LaunchChecklist | null> {
    try {
        const response = await fetch('/api/dashboard/overview', { cache: 'no-store', headers: bizHeaders(bizId) });
        const json = (await response.json()) as { ok?: boolean; data?: { launchChecklist?: LaunchChecklist } };
        return (response.ok && json.ok && json.data?.launchChecklist) || null;
    } catch {
        return null;
    }
}

/**
 * «Готово. Следующий шаг: …» on every page of the cabinet while a new business is being set up: after each save it reads the checklist
 * of the home and leads on, and once somebody can be booked it says so and leads to the link for clients. The app does the same after a
 * save (announceNextLaunchStep).
 */
export function LaunchGuide({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const pathname = usePathname();
    const [notice, setNotice] = useState<Notice | null>(null);

    useEffect(() => {
        let timer: number | undefined;
        let asked = 0;
        const onSaved = (event: Event) => {
            if (!isLaunching(bizId)) return;
            const added = (event as CustomEvent<PagesChange | null>).detail?.added;
            const mine = ++asked;
            setNotice(null);
            window.clearTimeout(timer);
            timer = window.setTimeout(async () => {
                const checklist = await readChecklist(bizId);
                if (!checklist || mine !== asked) return;
                if (checklist.bookable) setLaunching(bizId, false);
                setNotice({ checklist, added });
            }, SETTLE_MS);
        };
        window.addEventListener(PAGES_CHANGED_EVENT, onSaved);
        return () => {
            asked += 1;
            window.clearTimeout(timer);
            window.removeEventListener(PAGES_CHANGED_EVENT, onSaved);
        };
    }, [bizId]);

    // The home shows all of it by itself.
    if (!notice || pathname === HOME) return null;
    const { bookable } = notice.checklist;
    const { next } = launchPlan(notice.checklist);
    // On the page of the next step there is nowhere to lead.
    if (!bookable && (!next || next.href.split('#')[0] === pathname)) return null;

    const step = !bookable && next ? launchStepText(next, t) : null;
    const close = () => setNotice(null);

    return (
        <div
            role="status"
            data-testid="launch-guide"
            // Above the bar of a phone; it lies over the page, so it stays small and can be closed.
            className="kz-fade-in fixed inset-x-2 bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+4.75rem)] z-[88] rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-xl)] md:inset-x-auto md:bottom-6 md:right-6 md:w-[24rem]"
        >
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--status-success-soft)] text-sm font-semibold text-[var(--status-success-text)]">✓</span>
                <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--text-primary)]">
                        {step ? t('dashboard.launch.next.title').replace('{step}', step.title) : t('dashboard.bookingLink.first.title')}
                    </p>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">{step ? step.hint : t('dashboard.launch.next.linkText')}</p>
                </div>
                <button
                    type="button"
                    onClick={close}
                    aria-label={t('common.closeNotification')}
                    className="kz-press kz-press-sm -m-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-lg text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]"
                >
                    <span aria-hidden="true">×</span>
                </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
                <Link href={step && next ? next.href : HOME} onClick={close} className={buttonStyles({ className: 'flex-1 text-center' })}>
                    {step ? step.action : t('dashboard.launch.next.link')}
                </Link>
                {step && notice.added === 'service' ? (
                    <Link href="/dashboard/services/new" onClick={close} className={buttonStyles({ variant: 'outline', className: 'flex-1 text-center' })}>
                        {t('dashboard.launch.next.moreServices')}
                    </Link>
                ) : null}
            </div>
        </div>
    );
}
