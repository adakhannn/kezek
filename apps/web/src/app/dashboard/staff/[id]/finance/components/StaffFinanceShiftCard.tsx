'use client';

import { formatInTimeZone } from 'date-fns-tz';
import { useRef, useState } from 'react';

import { PromotionRevertControl } from './PromotionRevertControl';

import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { formatMoney } from '@/lib/finance/financeFormat';
import { formatHours } from '@/lib/finance/financeTexts';
import { shiftLineBenefitLabel } from '@/lib/finance/shiftLineLabel';
import type { StaffFinanceStatsShift } from '@/lib/finance/types';
import { logError } from '@/lib/log';



export function StaffFinanceShiftCard({
    shift,
    locale,
    t,
    onHoursUpdated,
    readOnly = false,
}: {
    shift: StaffFinanceStatsShift;
    locale: string;
    t: (key: string, fallback: string) => string;
    onHoursUpdated?: () => void | Promise<void>;
    /** «Финансы» are off: the hours of a closed shift are not changed. */
    readOnly?: boolean;
}) {
    const [isExpanded, setIsExpanded] = useState(shift.status === 'open');
    const [isEditingHours, setIsEditingHours] = useState(false);
    const [hoursInput, setHoursInput] = useState(() => {
        const current = shift.hours_worked ?? 0;
        return Number.isFinite(current) ? current.toFixed(2) : '0.00';
    });
    const [editVersion, setEditVersion] = useState<{ id: string; revision: number } | null>(null);
    const [requiresReview, setRequiresReview] = useState(false);
    const saveLock = useRef(false);
    const [isSavingHours, setIsSavingHours] = useState(false);
    const [inlineError, setInlineError] = useState<string | null>(null);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    const shiftDate = shift.shift_date.split('-').reverse().join('.');
    const openedTime = shift.opened_at ? formatInTimeZone(new Date(shift.opened_at), shift.timezone, 'HH:mm') : null;
    const closedTime = shift.closed_at ? formatInTimeZone(new Date(shift.closed_at), shift.timezone, 'HH:mm') : null;
    const guaranteeDominates = shift.guaranteed_amount > 0 && shift.guaranteed_amount > shift.master_share;

    async function saveEditedHours() {
        if (saveLock.current || requiresReview || !editVersion) return;
        const raw = hoursInput.trim().replace(',', '.');
        const nextValue = Number(raw);
        if (!raw || !Number.isFinite(nextValue) || nextValue < 0 || nextValue > shift.day_hours) {
            setInlineError(t('finance.staffStats.editHoursInvalid', 'Invalid hours value'));
            return;
        }

        setInlineError(null);
        setUpgrade(null);
        try {
            saveLock.current = true;
            setIsSavingHours(true);
            const response = await fetch(`/api/dashboard/staff-shifts/${editVersion.id}/update-hours`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    hours_worked: nextValue,
                    expectedRevision: editVersion.revision,
                }),
            });
            const json = await response.json().catch(() => ({}));
            // A plan without finance edits: nothing to review, the owner needs another plan.
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!response.ok || !json.ok) {
                if (response.status === 409 || response.status >= 500) setRequiresReview(true);
                throw new Error(json.message || `HTTP_${response.status}`);
            }
            setIsEditingHours(false);
            await onHoursUpdated?.();
        } catch (error) {
            logError('StaffFinanceShiftCard', 'Failed to update shift hours', error);
            setRequiresReview(true);
            setInlineError(error instanceof Error ? error.message : t('finance.staffStats.editHoursError', 'Failed to update hours'));
        } finally {
            saveLock.current = false;
            setIsSavingHours(false);
        }
    }

    return (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
            <button
                type="button"
                className="relative flex w-full flex-col items-stretch justify-between gap-3 py-4 pl-4 pr-12 text-left transition sm:flex-row sm:items-start sm:gap-4 sm:pr-4 hover:bg-[var(--surface-card)]"
                onClick={() => setIsExpanded((value) => !value)}
            >
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="type-label text-[var(--text-primary)]">{shiftDate}</p>
                        <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                shift.status === 'open'
                                    ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]'
                                    : 'bg-[var(--surface-raised)] text-[var(--text-secondary)]'
                            }`}
                        >
                            {shift.status === 'open'
                                ? t('finance.staffStats.status.open', 'Open')
                                : t('finance.staffStats.status.closed', 'Closed')}
                        </span>
                        {shift.status === 'open' ? (
                            <span className="type-caption text-[var(--status-warning-text)]">{t('finance.preliminary', 'предварительно')}</span>
                        ) : null}
                        {shift.auto_closed ? (
                            <span className="inline-flex rounded-full bg-[var(--status-warning-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-warning-text)]">
                                {t('finance.autoClosed', 'Закрыта автоматически — проверьте часы')}
                            </span>
                        ) : null}
                        <span className="type-caption text-[var(--text-muted)]">
                            {shift.items.length} {t(`finance.staffStats.clientCount.${bookingCountForm(shift.items.length, locale === 'en' || locale === 'ky' ? locale : 'ru')}`, 'clients')}
                        </span>
                    </div>

                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {openedTime ? `${t('finance.staffStats.openedAt', 'Opened')}: ${openedTime}` : t('finance.shift.noOpenTime', 'No open time')}
                        {closedTime ? ` • ${t('finance.shift.closedAt', 'Closed')}: ${closedTime}` : ''}
                    </p>
                </div>

                <div className="space-y-1 sm:min-w-[220px] sm:text-right">
                    {/* The headline is the turnover (services only, docs/FINANCE_RULES.md), as in the app. */}
                    <p className="type-label text-[var(--text-primary)]">{t('finance.staffStats.turnover', 'Выручка')}: {formatMoney(shift.total_amount, locale, t)}</p>
                    <p className="type-caption text-[var(--text-muted)]">
                        {t('finance.staffStats.consumables', 'Consumables')}: {formatMoney(shift.consumables_amount, locale, t)}
                    </p>
                    <p className="type-caption text-[var(--status-success-text)]">
                        {t('finance.staffStats.toEmployee', 'Employee')}: {formatMoney(guaranteeDominates ? shift.guaranteed_amount : shift.master_share, locale, t)}
                    </p>
                    <p className="type-caption text-[var(--accent-text)]">
                        {t('finance.staffStats.toBusiness', 'Бизнесу')}: {formatMoney(shift.salon_share, locale, t)}
                    </p>
                </div>

                <svg
                    className={`absolute right-4 top-4 h-5 w-5 flex-shrink-0 sm:static sm:mt-1 text-[var(--text-muted)] transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
            </button>

            {isExpanded ? (
                <div className="border-t border-[var(--border-subtle)] px-4 py-4">
                    <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                            <p className="type-caption text-[var(--text-secondary)]">{t('finance.staffStats.baseShare', 'Base share')}</p>
                            <p className="type-label mt-1 text-[var(--text-primary)]">{formatMoney(shift.base_master_share ?? shift.master_share, locale, t)}</p>
                        </div>
                        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                            <p className="type-caption text-[var(--text-secondary)]" title={t('finance.hourlyMinimumHint', 'если доля меньше, бизнес доплатит до минимума')}>{t('finance.staffStats.guaranteedAmount', 'Минимум за часы')}</p>
                            <p className="type-label mt-1 text-[var(--text-primary)]">{formatMoney(shift.guaranteed_amount, locale, t)}</p>
                        </div>
                        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                            <p className="type-caption text-[var(--text-secondary)]">{t('finance.worked', 'Отработано')}</p>
                            <p className="type-label mt-1 text-[var(--text-primary)]">{shift.hours_worked !== null ? formatHours(shift.hours_worked, t) : '—'}</p>
                        </div>
                    </div>

                    {!readOnly && (shift.status === 'closed' || isEditingHours) ? (
                        <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    className="rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                                    disabled={isSavingHours || isEditingHours || !Number.isSafeInteger(shift.ledger_revision)}
                                    onClick={() => {
                                        const current = shift.hours_worked ?? 0;
                                        setHoursInput(Number.isFinite(current) ? current.toFixed(2) : '0.00');
                                        setEditVersion({ id: shift.id, revision: shift.ledger_revision });
                                        setRequiresReview(false);
                                        setInlineError(null);
                                        setIsEditingHours((value) => !value);
                                    }}
                                >
                                    {t('finance.staffStats.editHours', 'Adjust hours')}
                                </button>

                                {isEditingHours ? (
                                    <>
                                        <input
                                            type="number"
                                            aria-label={t('finance.staffStats.editHoursPrompt', 'Enter actual hours worked')}
                                            inputMode="decimal"
                                            min={0}
                                            max={shift.day_hours}
                                            step={0.25}
                                            disabled={isSavingHours || requiresReview}
                                            value={hoursInput}
                                            onChange={(event) => setHoursInput(event.target.value)}
                                            className="h-8 w-24 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2 text-xs text-[var(--text-primary)]"
                                        />
                                        <button
                                            type="button"
                                            className="rounded-[var(--radius-sm)] bg-[var(--accent-primary)] px-2.5 py-1 text-xs font-semibold text-[var(--text-inverse)] disabled:opacity-50"
                                            disabled={isSavingHours || requiresReview}
                                            onClick={() => {
                                                void saveEditedHours();
                                            }}
                                        >
                                            {isSavingHours ? t('finance.loading', 'Loading...') : t('common.save', 'Save')}
                                        </button>
                                        <button
                                            type="button"
                                            className="rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)]"
                                            disabled={isSavingHours}
                                            onClick={() => { setIsEditingHours(false); setRequiresReview(false); setInlineError(null); }}
                                        >
                                            {t('common.cancel', 'Cancel')}
                                        </button>
                                    </>
                                ) : null}
                            </div>
                            {requiresReview && onHoursUpdated ? <button type="button" disabled={isSavingHours} onClick={async () => {
                                await onHoursUpdated(); setIsEditingHours(false); setRequiresReview(false); setInlineError(null);
                            }}>{t('finance.staffStats.discardHoursReload', 'Discard input and reload shift')}</button> : null}
                            {inlineError ? <p className="type-caption mt-2 text-[var(--status-danger)]">{inlineError}</p> : null}
                            {upgrade ? <PlanUpgradeNotice className="mt-2" info={upgrade} onClose={() => setUpgrade(null)} /> : null}
                        </div>
                    ) : null}

                    <div className="mt-4 overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border-subtle)]">
                        <table className="stack-table min-w-full text-sm">
                            <thead className="bg-[var(--surface-card)]">
                                <tr className="text-left text-xs uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                    <th className="px-3 py-2">{t('finance.staffStats.client', 'Client')}</th>
                                    <th className="px-3 py-2">{t('finance.staffStats.service', 'Service')}</th>
                                    <th className="px-3 py-2 text-right">{t('finance.staffStats.amount', 'Amount')}</th>
                                    <th className="px-3 py-2 text-right">{t('finance.staffStats.consumables', 'Consumables')}</th>
                                    <th className="px-3 py-2 text-right">{t('finance.staffStats.createdAt', 'Created')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y px-3 sm:px-0 divide-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                                {shift.items.length === 0 ? (
                                    <tr>
                                        <td className="px-3 py-4 text-center text-xs text-[var(--text-muted)]" colSpan={5}>
                                            {t('finance.staffStats.noClients', 'No client entries in this shift')}
                                        </td>
                                    </tr>
                                ) : (
                                    shift.items.map((item) => {
                                        const createdAt = item.created_at
                                            ? formatInTimeZone(new Date(item.created_at), shift.timezone, 'HH:mm')
                                            : '—';
                                        return (
                                            <tr key={item.id}>
                                                <td className="px-3 py-2 font-medium text-[var(--text-primary)] sm:font-normal">
                                                    {item.client_name || t('finance.staffStats.clientNotSpecified', 'Unknown')}
                                                </td>
                                                <td data-full className="px-3 py-2 text-[var(--text-secondary)]">
                                                    {item.service_name || '—'}
                                                    {shiftLineBenefitLabel({ discountAmount: item.discount_amount, discountSource: item.discount_source, benefitKind: item.benefit_kind, benefitName: item.benefit_name, benefitNameKy: item.benefit_name_ky, benefitNameEn: item.benefit_name_en, packageAmount: item.package_amount, serviceAmount: item.service_amount }, locale, t) ? (
                                                        // R11: whose discount it is; R7: a promotion applied by mistake can be undone on an open shift.
                                                        <span className="mt-0.5 block text-xs text-[var(--text-muted)]" data-testid="shift-line-discount">
                                                            {shiftLineBenefitLabel({ discountAmount: item.discount_amount, discountSource: item.discount_source, benefitKind: item.benefit_kind, benefitName: item.benefit_name, benefitNameKy: item.benefit_name_ky, benefitNameEn: item.benefit_name_en, packageAmount: item.package_amount, serviceAmount: item.service_amount }, locale, t)}
                                                        </span>
                                                    ) : null}
                                                    {(item.certificate_amount ?? 0) > 0 ? (
                                                        <span className="mt-0.5 block text-xs text-[var(--text-muted)]" data-testid="shift-line-certificate">{t('certificates.line.paid', 'Сертификат: {amount}').replace('{amount}', () => formatMoney(item.certificate_amount, locale, t))}</span>
                                                    ) : null}
                                                    {shift.status === 'open' && item.discount_source === 'promotion' && item.booking_id ? (
                                                        <PromotionRevertControl bookingId={item.booking_id} t={t} onReverted={onHoursUpdated} />
                                                    ) : null}
                                                </td>
                                                <td data-label={t('finance.staffStats.amount', 'Amount')} className="px-3 py-2 text-right text-[var(--text-primary)]">
                                                    {formatMoney(item.service_amount, locale, t)}
                                                </td>
                                                <td data-label={t('finance.staffStats.consumables', 'Consumables')} className="px-3 py-2 text-right text-[var(--status-warning-text)]">
                                                    {formatMoney(item.consumables_amount, locale, t)}
                                                </td>
                                                <td data-label={t('finance.staffStats.createdAt', 'Created')} className="px-3 py-2 text-right text-[var(--text-muted)]">{createdAt}</td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
