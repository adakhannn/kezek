import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { refreshBookingsToDecide } from '../../components/bookingsToDecide';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useLanguage } from '../../i18n';
import { createTimeOff, type TimeOffInput } from './api';
import { staffErrorMessage } from './errors';

const isOccupied = (error: unknown) => (error as { details?: { error?: string } } | null)?.details?.error === 'day_off_occupied';

/**
 * Closes days of a master as an absence; returns how many bookings were left to decide. `closeWithBookings` is «Закрыть и
 * решить позже»: without it clients' bookings refuse the absence. When the group already rests on these days (the day-off picks), one
 * question sets the absence over the rule, as on the website; the answer holds for the second step of the same dates.
 */
export function useCloseDays(bizId: string, staffId: string) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const overRule = useRef('');

    return useCallback(async (input: TimeOffInput, closeWithBookings = false): Promise<number> => {
        const dates = `${input.from}/${input.to}`;
        const send = (confirmOverRule: boolean) => createTimeOff(bizId, staffId, {
            ...input, ...(confirmOverRule ? { confirmOverRule: true } : {}), ...(closeWithBookings ? { closeWithBookings: true } : {}),
        });
        let left: number;
        try {
            left = await send(overRule.current === dates);
        } catch (error) {
            if (!isOccupied(error)) throw error;
            const accepted = await confirm({
                title: t('manageStaff.scheduleForm.overRuleConfirm'),
                message: staffErrorMessage(error, t('manageStaff.scheduleForm.absenceSaveError'), t),
                confirmLabel: t('manageStaff.scheduleForm.overRuleConfirm'),
                cancelLabel: t('manageStaff.common.cancel'),
            });
            if (!accepted) throw error;
            overRule.current = dates;
            left = await send(true);
        }
        overRule.current = '';
        refreshBookingsToDecide(queryClient);
        return left;
    }, [bizId, staffId, confirm, queryClient, t]);
}
