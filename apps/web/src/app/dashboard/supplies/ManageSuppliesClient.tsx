'use client';

import { SUPPLY_LIMITS, type SupplyFinishResult, type SupplyRound, type SupplySettings } from '@shared-client/supplies';
import { useState } from 'react';

import {
    BranchSelect,
    SUPPLY_CARD,
    SupplyDuplicateDialog,
    SupplyFeedback,
    SupplyItemDialog,
    SupplyItemRow,
    SupplyList,
    SupplySection,
} from '@/app/_components/supplies/SupplyParts';
import { useSuppliesBoard } from '@/app/_components/supplies/useSuppliesBoard';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { Skeleton } from '@/components/ui/Skeleton';
import {
    MANAGER_SUPPLIES,
    finishSupplyRound,
    startSupplyRound,
    stopSupplyRound,
    updateSupplyRound,
    updateSupplySettings,
} from '@/lib/supplies/suppliesClient';
import { fill, nextDay, parseTotalAmount, plannedTitle, plural, type SuppliesT } from '@/lib/supplies/suppliesView';

const TEXTAREA = 'w-full min-h-[88px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:outline-none sm:text-sm';

/**
 * «Закупки» of the owner / admin / manager (/dashboard/supplies; supplies SPEC §2–§3, the app's
 * ManageSuppliesScreen): the list of a branch with its planned date and note; «Начать закупку» turns it into a
 * checklist (tick = bought, «Не нашёл», remove with «Отменить»), read again every 15 s while shopping;
 * «Завершить закупку» with a total and the next date (prefilled); «Отменить закупку» keeps the marks; history
 * and the business's settings.
 */
export default function ManageSuppliesClient({ initialBranchId = null }: { initialBranchId?: string | null }) {
    const board = useSuppliesBoard(MANAGER_SUPPLIES, initialBranchId);
    const { t, lang, data, loadState, items, inactive, busy } = board;
    const bizId = useDashboardBizId();
    const [roundOpen, setRoundOpen] = useState(false);
    const [finishOpen, setFinishOpen] = useState(false);
    const [stopOpen, setStopOpen] = useState(false);

    if (loadState === 'hidden') return <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />;
    if (loadState === 'forbidden') return <EmptyState title={t('manageSupplies.forbidden')} />;
    if (!data) {
        return loadState === 'error' ? (
            <AlertBanner variant="danger" message={t('supplies.loadError')}
                action={<Button type="button" size="sm" variant="secondary" onClick={() => void board.load()}>{t('manageDaysOff.retry')}</Button>} />
        ) : (
            <div className="space-y-3" aria-busy="true">
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-64 w-full" />
            </div>
        );
    }

    const { round, settings, today } = data.board;
    const branchId = data.branchId;
    const shopping = round.status === 'shopping';
    const listed = items.filter((item) => item.status !== 'removed' && item.status !== 'carried');
    const removed = items.filter((item) => item.status === 'removed');
    const pendingCount = listed.filter((item) => item.status === 'pending').length;
    const boughtCount = listed.filter((item) => item.status === 'bought').length;
    const outCount = listed.filter((item) => item.status === 'pending' && item.urgency === 'out').length;
    const carryCount = listed.filter((item) => item.status === 'pending' || item.status === 'not_found').length;
    const marking = board.marking.size > 0;
    const roundId = round.id;

    // While shopping the pending count alone read as «0 items · 1 of 1 bought»: show the progress instead.
    const summary = [
        shopping
            ? fill(t('manageSupplies.boughtOf'), { bought: boughtCount, total: listed.length })
            : plural(t, lang, 'supplies.items', pendingCount),
        outCount ? fill(t('manageSupplies.outCount'), { count: outCount }) : null,
    ].filter(Boolean).join(' · ');

    const changeSettings = (patch: Partial<SupplySettings>) => void board.run(() => updateSupplySettings(patch, bizId), t('manageSupplies.saved'));

    return (
        <div className="flex flex-col gap-6">
            <BranchSelect branches={data.branches} value={branchId} disabled={busy} t={t} closedLabel onSelect={board.selectBranch} />

            <section className={SUPPLY_CARD} data-testid="supplies-round">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold text-[var(--text-primary)]">{plannedTitle(round.plannedDate, t, lang)}</h2>
                    <Badge variant={shopping ? 'warning' : 'neutral'} data-testid="supplies-round-status">
                        {t(shopping ? 'manageSupplies.status.shopping' : 'manageSupplies.status.open')}
                    </Badge>
                </div>
                <p className="text-sm text-[var(--text-secondary)]" data-testid="supplies-summary">{summary}</p>
                {round.note && <p className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{round.note}</p>}
                {!inactive && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                        {shopping ? (
                            <>
                                <Button type="button" disabled={busy || marking} onClick={() => setFinishOpen(true)} data-testid="supplies-finish">
                                    {t('manageSupplies.finish')}
                                </Button>
                                <Button type="button" variant="outline" disabled={busy || marking} onClick={() => setStopOpen(true)} data-testid="supplies-stop">
                                    {t('manageSupplies.stop')}
                                </Button>
                            </>
                        ) : (
                            <Button type="button" disabled={busy || marking || !roundId || pendingCount === 0} data-testid="supplies-start"
                                title={pendingCount === 0 ? t('manageSupplies.startEmptyHint') : undefined}
                                onClick={() => roundId && void board.run(() => startSupplyRound({ branchId, roundId }), t('manageSupplies.started'))}>
                                {t('manageSupplies.start')}
                            </Button>
                        )}
                        <Button type="button" variant="secondary" disabled={busy} onClick={board.openAdd} data-testid="supplies-add">{t('supplies.add')}</Button>
                        <Button type="button" variant="ghost" disabled={busy} onClick={() => setRoundOpen(true)} data-testid="supplies-edit-round">
                            {t('manageSupplies.editRound')}
                        </Button>
                    </div>
                )}
            </section>

            {inactive && <AlertBanner variant="warning" message={t('supplies.branchInactive')} compact />}
            <SupplyFeedback board={board} />

            <SupplySection title={shopping ? t('manageSupplies.checklistTitle') : t('supplies.listTitle')}
                caption={shopping ? t('manageSupplies.checklistHint') : undefined} testId="supplies-list">
                {listed.length ? (
                    <SupplyList>
                        {listed.map((item) => (
                            <SupplyItemRow key={item.id} item={item} t={t} locale={lang} checklist={shopping} actions={board.actionsOf(item)}
                                onAction={board.runAction} />
                        ))}
                    </SupplyList>
                ) : (
                    <EmptyState compact title={t('supplies.emptyTitle')} description={inactive ? undefined : t('manageSupplies.emptyMessage')}
                        action={inactive ? undefined : <Button type="button" variant="outline" onClick={board.openAdd}>{t('supplies.add')}</Button>} />
                )}
            </SupplySection>

            {removed.length > 0 && (
                <SupplySection title={t('supplies.removedTitle')} caption={t('supplies.removedCaption')} testId="supplies-removed">
                    <SupplyList>
                        {removed.map((item) => (
                            <SupplyItemRow key={item.id} item={item} t={t} locale={lang} actions={board.actionsOf(item)} onAction={board.runAction} />
                        ))}
                    </SupplyList>
                </SupplySection>
            )}

            <Link href={`/dashboard/supplies/history?branchId=${encodeURIComponent(branchId)}`} data-testid="supplies-history-link"
                className={`${SUPPLY_CARD} block font-semibold text-[var(--accent-text)] hover:bg-[var(--surface-raised)]`}>
                {t('manageSupplies.history')} →
            </Link>

            <SupplySection title={t('manageSupplies.settings')} testId="supplies-settings">
                <SettingSwitch label={t('manageSupplies.staffCanAdd')} hint={t('manageSupplies.staffCanAddHint')} checked={settings.staffCanAdd}
                    disabled={busy} testId="supplies-staff-can-add" onChange={(staffCanAdd) => changeSettings({ staffCanAdd })} />
                <SettingSwitch label={t('manageSupplies.notifyOut')} hint={t('manageSupplies.notifyOutHint')} checked={settings.notifyOut}
                    disabled={busy} testId="supplies-notify-out" onChange={(notifyOut) => changeSettings({ notifyOut })} />
                <SettingSwitch label={t('manageSupplies.notifyReminders')} hint={t('manageSupplies.notifyRemindersHint')} checked={settings.notifyReminders}
                    disabled={busy} testId="supplies-notify-reminders" onChange={(notifyReminders) => changeSettings({ notifyReminders })} />
            </SupplySection>

            <SupplyItemDialog board={board} actor={MANAGER_SUPPLIES} />
            <SupplyDuplicateDialog board={board} />

            <RoundDialog open={roundOpen} round={round} today={today} busy={busy} t={t} onClose={() => setRoundOpen(false)}
                onSave={async (patch) => {
                    const saved = await board.run(() => updateSupplyRound({ branchId, ...(roundId ? { roundId } : {}), ...patch }), t('manageSupplies.saved'));
                    if (saved) setRoundOpen(false);
                }} />

            <FinishDialog open={finishOpen} round={round} today={today} carryCount={carryCount} busy={busy} t={t} lang={lang}
                onClose={() => setFinishOpen(false)}
                onFinish={async (values) => {
                    if (!roundId) return;
                    const done = await board.run(
                        () => finishSupplyRound({ branchId, roundId, ...values }),
                        (result: SupplyFinishResult) => (result.carried > 0 ? plural(t, lang, 'manageSupplies.finishedCarried', result.carried) : t('manageSupplies.finished')),
                    );
                    if (done) setFinishOpen(false);
                }} />

            <ConfirmDialog
                open={stopOpen}
                onClose={() => setStopOpen(false)}
                onConfirm={() => {
                    setStopOpen(false);
                    if (roundId) void board.run(() => stopSupplyRound({ branchId, roundId }), t('manageSupplies.stopped'));
                }}
                title={t('manageSupplies.stopTitle')}
                message={t('manageSupplies.stopBody')}
                confirmLabel={t('manageSupplies.stop')}
                cancelLabel={t('manageSupplies.keepShopping')}
                isLoading={busy}
            />
        </div>
    );
}

function SettingSwitch({ label, hint, checked, disabled, testId, onChange }: {
    label: string; hint: string; checked: boolean; disabled: boolean; testId: string; onChange: (value: boolean) => void;
}) {
    return (
        <label className="flex min-h-11 cursor-pointer items-start justify-between gap-4">
            <span className="min-w-0 space-y-0.5">
                <span className="block font-medium text-[var(--text-primary)]">{label}</span>
                <span className="block text-sm text-[var(--text-muted)]">{hint}</span>
            </span>
            <input type="checkbox" role="switch" className="mt-1 h-6 w-11 shrink-0 cursor-pointer accent-[var(--ink-fill)]"
                checked={checked} disabled={disabled} aria-checked={checked} onChange={(event) => onChange(event.target.checked)} data-testid={testId} />
        </label>
    );
}

/** Planned date (optional, from today) and a note for the whole purchase. */
function RoundDialog({ open, round, today, busy, t, onClose, onSave }: {
    open: boolean; round: SupplyRound; today: string; busy: boolean; t: SuppliesT;
    onClose: () => void; onSave: (patch: { plannedDate: string | null; note: string | null }) => void;
}) {
    const [date, setDate] = useState('');
    const [note, setNote] = useState('');
    const [wasOpen, setWasOpen] = useState(false);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setDate(round.plannedDate ?? '');
            setNote(round.note ?? '');
        }
    }
    return (
        <Dialog open={open} onClose={() => { if (!busy) onClose(); }} title={t('manageSupplies.roundTitle')} size="sm"
            footer={
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
                    <Button type="button" disabled={busy} isLoading={busy} data-testid="supplies-round-save"
                        onClick={() => onSave({ plannedDate: date || null, note: note.trim() || null })}>{t('manageSupplies.save')}</Button>
                </div>
            }>
            <div className="space-y-4">
                <Input type="date" label={t('manageSupplies.plannedDate')} value={date} min={today} helperText={t('manageSupplies.plannedDateHint')}
                    onChange={(event) => setDate(event.target.value)} data-testid="supplies-round-date" />
                <label className="block space-y-1.5">
                    <span className="type-caption block font-medium text-[var(--text-secondary)]">{t('manageSupplies.note')}</span>
                    <textarea className={TEXTAREA} value={note} maxLength={SUPPLY_LIMITS.noteMax} placeholder={t('manageSupplies.notePlaceholder')}
                        onChange={(event) => setNote(event.target.value)} data-testid="supplies-round-note" />
                </label>
            </div>
        </Dialog>
    );
}

/**
 * «Завершить закупку»: what happens to the list, an optional total and the next planned date, prefilled with
 * the server's suggestion (suggestedNextDate) and allowed to stay empty.
 */
function FinishDialog({ open, round, today, carryCount, busy, t, lang, onClose, onFinish }: {
    open: boolean; round: SupplyRound; today: string; carryCount: number; busy: boolean; t: SuppliesT; lang: 'ru' | 'ky' | 'en';
    onClose: () => void; onFinish: (values: { totalAmount: number | null; nextDate: string | null }) => void;
}) {
    const [amount, setAmount] = useState('');
    const [nextDate, setNextDate] = useState('');
    const [touched, setTouched] = useState(false);
    const [wasOpen, setWasOpen] = useState(false);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setAmount('');
            setTouched(false);
            setNextDate(round.suggestedNextDate ?? '');
        }
    }
    const parsed = parseTotalAmount(amount);
    const submit = () => {
        setTouched(true);
        if (parsed === 'invalid') return;
        onFinish({ totalAmount: parsed, nextDate: nextDate || null });
    };
    return (
        <Dialog open={open} onClose={() => { if (!busy) onClose(); }} title={t('manageSupplies.finishTitle')} size="sm"
            footer={
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
                    <Button type="button" disabled={busy} isLoading={busy} onClick={submit} data-testid="supplies-finish-submit">{t('manageSupplies.finish')}</Button>
                </div>
            }>
            <div className="space-y-4">
                <p className="text-sm text-[var(--text-secondary)]">{t('manageSupplies.finishBody')}</p>
                {carryCount > 0 && <p className="text-sm font-medium text-[var(--text-primary)]" data-testid="supplies-carry-count">{plural(t, lang, 'manageSupplies.carryCount', carryCount)}</p>}
                <Input label={`${t('manageSupplies.totalAmount')}, ${t('booking.currency')}`} value={amount} inputMode="decimal" placeholder="0"
                    helperText={t('manageSupplies.totalAmountHint')} error={touched && parsed === 'invalid' ? t('manageSupplies.amountInvalid') : undefined}
                    onChange={(event) => setAmount(event.target.value)} data-testid="supplies-finish-amount" />
                <Input type="date" label={t('manageSupplies.nextDate')} value={nextDate} min={nextDay(today)} helperText={t('manageSupplies.nextDateHint')}
                    onChange={(event) => setNextDate(event.target.value)} data-testid="supplies-finish-date" />
            </div>
        </Dialog>
    );
}
