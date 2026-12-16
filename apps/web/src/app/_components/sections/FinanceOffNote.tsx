'use client';

import { financeOffLines, parseFinanceOffPeriods, type FinanceOffPeriods } from '@shared-client/sections';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { formatMoney } from '@/lib/finance/financeFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/** A business (managers) or one master (himself, or his manager); from and to are days of the business, '' = not known yet. */
export type FinanceOffScope = { bizId?: string | null; staffId?: string | null; branchId?: string | null; from: string; to: string };
/** off: null until read or when the read failed. */
export type FinanceOffState = { off: FinanceOffPeriods | null; failed: boolean };

/** The days without amounts inside the period a screen shows (GET /api/me/finance-off-periods, docs/BUSINESS_SECTIONS.md). */
export function useFinanceOff({ bizId, staffId, branchId, from, to }: FinanceOffScope): FinanceOffState {
    const [answer, setAnswer] = useState<{ query: string; off: FinanceOffPeriods | null }>({ query: '', off: null });
    const query = (bizId || staffId) && from && to
        ? new URLSearchParams({ ...(bizId ? { bizId } : {}), ...(staffId ? { staffId } : {}), ...(branchId ? { branchId } : {}), from, to }).toString()
        : '';
    useEffect(() => {
        if (!query) return;
        let ignore = false;
        void (async () => {
            const off = await fetch(`/api/me/finance-off-periods?${query}`, { cache: 'no-store' })
                .then(async (response) => (response.ok ? parseFinanceOffPeriods(await response.json()) : null))
                .catch(() => null);
            if (!ignore) setAnswer({ query, off });
        })();
        return () => { ignore = true; };
    }, [query]);
    // An answer about another period says nothing about this one.
    return answer.query === query && query ? { off: answer.off, failed: answer.off === null } : { off: null, failed: false };
}

export function useFinanceOffText() {
    const { t, locale } = useLanguage();
    return (off: FinanceOffPeriods) => financeOffLines(off, t,
        (date) => formatLocalizedDate(new Date(`${date}T00:00:00Z`), locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }),
        (amount) => formatMoney(amount, locale, (key, fallback) => t(key, fallback)));
}

/** Named on every screen with sums: a period without finance must not look like a period without work. */
export function FinanceOffNote({ state }: { state: FinanceOffState }) {
    const { t } = useLanguage();
    const text = useFinanceOffText();
    if (state.failed) return <div data-testid="finance-off-unknown"><AlertBanner variant="warning" message={t('sections.financeOff.unknown')} compact /></div>;
    const lines = state.off ? text(state.off) : [];
    if (lines.length === 0) return null;
    return <div data-testid="finance-off-note"><AlertBanner variant="warning" title={t('sections.financeOff.title')} message={lines.join('\n')} compact className="whitespace-pre-line" /></div>;
}
