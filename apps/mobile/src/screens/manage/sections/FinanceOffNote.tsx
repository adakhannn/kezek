import { useQuery } from '@tanstack/react-query';
import { financeOffLines, parseFinanceOffPeriods, type FinanceOffPeriods } from '@shared-client/sections';

import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { formatYmd } from '../../../utils/format';
import { formatMoney } from '../opsKit/money';

/** A business (managers) or one master (himself, or his manager); from and to are days of the business, '' = not known yet. */
export type FinanceOffScope = { bizId?: string | null; staffId?: string | null; branchId?: string | null; from: string; to: string };
/** off: null until read or when the read failed. */
export type FinanceOffState = { off: FinanceOffPeriods | null; failed: boolean };

async function fetchFinanceOff(query: string): Promise<FinanceOffPeriods> {
    const off = parseFinanceOffPeriods(await apiRequest(`/api/me/finance-off-periods?${query}`));
    if (!off) throw new Error('The days without finance were not read');
    return off;
}

/** The days without amounts inside the period a screen shows, as on the website (docs/BUSINESS_SECTIONS.md). */
export function useFinanceOff({ bizId, staffId, branchId, from, to }: FinanceOffScope): FinanceOffState {
    const params = Object.entries({ bizId, staffId, branchId, from, to }).filter(([, value]) => value)
        .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`).join('&');
    const { data, isError } = useQuery({
        queryKey: ['business-sections', 'finance-off', params],
        queryFn: () => fetchFinanceOff(params),
        enabled: !!(bizId || staffId) && !!from && !!to,
        retry: false,
        staleTime: 60_000,
    });
    return { off: data ?? null, failed: isError && !data };
}

export function useFinanceOffText() {
    const { t, locale } = useLanguage();
    return (off: FinanceOffPeriods) => financeOffLines(off, (key) => t(key as MobileI18nKey), (date) => formatYmd(date, locale), (amount) => formatMoney(amount, t));
}

/** Named on every screen with sums: a period without finance must not look like a period without work. */
export function FinanceOffNote({ state }: { state: FinanceOffState }) {
    const { t } = useLanguage();
    const text = useFinanceOffText();
    if (state.failed) return <FeedbackBanner variant="warning" message={t('sections.financeOff.unknown')} compact />;
    const lines = state.off ? text(state.off) : [];
    return lines.length === 0 ? null : <FeedbackBanner variant="warning" title={t('sections.financeOff.title')} message={lines.join('\n')} compact />;
}
