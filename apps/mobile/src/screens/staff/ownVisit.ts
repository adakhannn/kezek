import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { getErrorMessage } from '../../lib/errors';
import { localizedClientName } from '../../utils/clientName';
import { bizHeaders } from '../manage/assistant/assistantApi';
import type { UpcomingBooking } from './types';

/** A visit that has begun, not before the day «Финансы» were switched off (that day has sums), and that nobody finished yet. */
export function canMarkOwnVisit(booking: UpcomingBooking, since: string | null | undefined, now: number = Date.now()): boolean {
    const start = Date.parse(booking.start_at);
    return (booking.status === 'hold' || booking.status === 'confirmed') && !!since && start >= Date.parse(since) && start <= now;
}

/** «Пришёл» on the master's own visit while «Финансы» are off (docs/BUSINESS_SECTIONS.md); the server checks both again. */
export function useOwnVisit(bizId: string | null | undefined) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [markingId, setMarkingId] = useState<string | null>(null);

    const mark = async (booking: UpcomingBooking) => {
        if (markingId || !bizId) return;
        const accepted = await confirm({
            title: t('sections.ownVisit.confirm'),
            message: t('sections.ownVisit.confirmText', { name: (booking.client_name && localizedClientName(booking.client_name, t)) || t('staff.client') }),
            confirmLabel: t('sections.ownVisit.mark'),
            cancelLabel: t('catalog.common.cancel'),
        });
        if (!accepted) return;
        setMarkingId(booking.id);
        try {
            await apiRequest(`/api/bookings/${encodeURIComponent(booking.id)}/mark-own-visit`, { method: 'POST', headers: bizHeaders(bizId) });
            showToast(t('sections.ownVisit.done'), 'success');
        } catch (error) {
            showToast(getErrorMessage(error, t('sections.ownVisit.error'), t), 'error');
        } finally {
            setMarkingId(null);
            // In both cases the list shows what is stored: the visit may have been finished or moved meanwhile.
            void queryClient.invalidateQueries({ queryKey: ['staff-bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['booking', booking.id] });
            void queryClient.invalidateQueries({ queryKey: ['business-sections'] });
        }
    };
    return { mark: (booking: UpcomingBooking) => void mark(booking), markingId };
}
