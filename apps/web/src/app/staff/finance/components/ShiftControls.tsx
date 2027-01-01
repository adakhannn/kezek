// apps/web/src/app/staff/finance/components/ShiftControls.tsx

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';

interface ShiftControlsProps {
    hasShift: boolean;
    isOpen: boolean;
    isClosed: boolean;
    isDayOff: boolean;
    /** A shift is opened today only; a former one may be opened again. */
    pastDay?: boolean;
    /** The day is free because the branch is closed. */
    branchClosed?: boolean;
    loading: boolean;
    saving: boolean;
    staffId?: string;
    onOpenShift: () => void;
    onCloseShift: () => void;
    onRefresh: () => void;
}

export function ShiftControls({
    hasShift,
    isOpen,
    isClosed,
    isDayOff,
    pastDay = false,
    branchClosed = false,
    loading,
    saving,
    staffId,
    onOpenShift,
    onCloseShift,
    onRefresh,
}: ShiftControlsProps) {
    const { t } = useLanguage();

    // Открыть смену можно только если на дату ещё нет смены.
    // При закрытой смене показываем не «Открыть», а отдельную кнопку переоткрытия,
    // чтобы не создавать ощущение двух смен за день.
    const canShowShiftAvailability = !hasShift && !pastDay;

    return (
        <div className="flex gap-2 items-center flex-wrap">
            {canShowShiftAvailability && (
                <>
                    {isDayOff ? (
                        <div className="text-sm text-[var(--status-warning-text)] font-medium px-3 py-2 bg-[var(--status-warning-soft)] rounded-md border border-[var(--status-warning-border)]">
                            {t(branchClosed ? 'branchClosed.short' : staffId ? 'staff.finance.shift.dayOffOwner' : 'staff.finance.shift.dayOff')}
                        </div>
                    ) : (
                        <Button
                            variant="primary"
                            onClick={onOpenShift}
                            disabled={loading || saving || isDayOff}
                            isLoading={saving}
                        >
                            {t('staff.finance.shift.open', 'Открыть смену')}
                        </Button>
                    )}
                </>
            )}
            {isOpen && (
                <>
                    <Button
                        variant="outline"
                        onClick={onRefresh}
                        disabled={loading || saving}
                    >
                        {t('staff.finance.shift.refresh', 'Обновить')}
                    </Button>
                    {/* Closing ends the day: it must not look like the open button (it asks first). */}
                    <Button
                        variant="danger"
                        onClick={onCloseShift}
                        disabled={loading || saving}
                        isLoading={saving}
                    >
                        {t('staff.finance.shift.close', 'Закрыть смену')}
                    </Button>
                </>
            )}
            {isClosed && hasShift && staffId && (
                <Button
                    variant="outline"
                    onClick={onOpenShift}
                    disabled={loading || saving}
                    isLoading={saving}
                >
                    {t('staff.finance.shift.reopen', 'Переоткрыть')}
                </Button>
            )}
        </div>
    );
}

