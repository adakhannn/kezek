import { type ElsewhereTime, parseElsewhereTimes } from '@shared-client/dayCalendar';
import { useEffect, useState } from 'react';

import { logError } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';
import { dayBoundsInTz } from '@/lib/time';

const NONE: readonly ElsewhereTime[] = [];

/**
 * When the masters of this business are taken in their other one that day (public.staff_elsewhere_times). Read again with every
 * reading of the bookings (`rows`). Without an answer the day is shown as it is: this is a remark to it.
 */
export function useStaffElsewhere(bizId: string, date: string, timezone: string, rows: readonly unknown[] | null): readonly ElsewhereTime[] {
    const key = `${bizId}|${date}|${timezone}`;
    const [state, setState] = useState<{ key: string; times: readonly ElsewhereTime[] }>({ key: '', times: NONE });

    useEffect(() => {
        if (!rows) return;
        const abort = new AbortController();
        void (async () => {
            try {
                const { start, end } = dayBoundsInTz(date, timezone);
                const { data, error } = await supabase.rpc('staff_elsewhere_times', { p_biz_id: bizId, p_from: start.toISOString(), p_to: end.toISOString() }).abortSignal(abort.signal);
                if (error) throw error;
                if (!abort.signal.aborted) setState({ key, times: parseElsewhereTimes(data) });
            } catch (error) {
                if (!abort.signal.aborted) logError('CalendarDaySection', 'Error loading the times in another business', error);
            }
        })();
        return () => abort.abort();
    }, [bizId, date, timezone, key, rows]);

    return state.key === key ? state.times : NONE;
}
