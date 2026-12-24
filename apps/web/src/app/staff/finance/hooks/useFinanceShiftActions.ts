import { NOTHING_AHEAD, type StaffDayAhead } from '@shared-client/queueBoard';
import { useCallback, useMemo, useState } from 'react';

import type { ShiftItem } from '../types';

type UseFinanceShiftActionsOptions = {
    localItems: ShiftItem[];
    mutations: {
        openShift: () => Promise<unknown>;
        closeShift: (items: ShiftItem[]) => Promise<unknown>;
        isOpening: boolean;
        isClosing: boolean;
        isSaving: boolean;
    };
    t: (key: string, fallback?: string) => string;
    /** Who is still ahead of this master; null when the shift is of an earlier day. Asked at the press: the page may be open since yesterday. */
    readAhead: () => Promise<StaffDayAhead> | null;
};

export function useFinanceShiftActions({
    localItems,
    mutations,
    t,
    readAhead,
}: UseFinanceShiftActionsOptions) {
    // Closing finalizes the day (bookings are marked done, packages used): it is asked first.
    const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
    const [closesToday, setClosesToday] = useState(false);
    // Null while it is being read: the question is not complete without it.
    const [ahead, setAhead] = useState<StaffDayAhead | null>(NOTHING_AHEAD);

    const handleOpenShift = useCallback(async () => {
        try {
            await mutations.openShift();
        } catch {
            // Error is already handled in the mutation layer.
        }
    }, [mutations]);

    /** The close button: shows the confirmation with the shift totals, closes nothing yet. */
    const handleCloseShift = useCallback(() => {
        const reading = readAhead();
        setCloseConfirmOpen(true);
        setClosesToday(reading !== null);
        setAhead(reading ? null : NOTHING_AHEAD);
        void reading?.then(setAhead);
    }, [readAhead]);

    const cancelCloseShift = useCallback(() => {
        setCloseConfirmOpen(false);
    }, []);

    /** The confirmation's «Закрыть смену». */
    const confirmCloseShift = useCallback(async () => {
        setCloseConfirmOpen(false);
        try {
            await mutations.closeShift(localItems);
        } catch {
            // Error is already handled in the mutation layer.
        }
    }, [localItems, mutations]);

    const shouldShowLoading =
        mutations.isOpening ||
        mutations.isClosing ||
        mutations.isSaving;

    const loadingMessage = useMemo(() => {
        if (mutations.isClosing) {
            return t('staff.finance.shift.closing', 'Закрытие смены...');
        }
        if (mutations.isOpening) {
            return t('staff.finance.shift.opening', 'Открытие смены...');
        }
        if (mutations.isSaving) {
            return t('staff.finance.clients.saving', 'Сохранение клиента...');
        }
        return t('staff.finance.loading', 'Загрузка данных смены...');
    }, [mutations.isClosing, mutations.isOpening, mutations.isSaving, t]);

    return {
        handleOpenShift,
        handleCloseShift,
        closeConfirmOpen,
        closesToday,
        ahead,
        cancelCloseShift,
        confirmCloseShift,
        loadingMessage,
        shouldShowLoading,
    };
}
