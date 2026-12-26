import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { usePlanErrorPrompt } from '../manage/billing/planErrors';
import { runStaffAction } from './api';
import { staffErrorMessage } from './errors';
import { staffQueryKeys } from './queryKeys';

/** Brings a hidden card back. Over the limit of the plan (409 plan_limit) the plans are offered. */
export function RestoreStaffButton({ bizId, bizName, tz, staffId, name }: { bizId: string; bizName?: string | null; tz?: string | null; staffId: string; name: string }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const showPlanError = usePlanErrorPrompt({ bizId, bizName: bizName ?? undefined, tz: tz ?? null });
    const [busy, setBusy] = useState(false);

    const restore = async () => {
        setBusy(true);
        try {
            await runStaffAction(bizId, staffId, 'restore');
            showToast(t('manageStaff.restored'), 'success');
            await queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(bizId) });
        } catch (error) {
            if (showPlanError(error)) return;
            showToast(staffErrorMessage(error, t('manageStaff.actionFailed'), t), 'error');
        } finally {
            setBusy(false);
        }
    };
    return (
        <Button
            title={t('manageStaff.staff.actions.restore')}
            onPress={() => void restore()}
            variant="outline"
            size="sm"
            loading={busy}
            accessibilityLabel={`${t('manageStaff.staff.actions.restore')}: ${name}`}
            testID={`manage-staff-restore-${staffId}`}
        />
    );
}
