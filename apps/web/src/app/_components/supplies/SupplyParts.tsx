'use client';

import { SUPPLY_LIMITS, SUPPLY_URGENCIES, type SupplyBranch, type SupplyItem, type SupplyUrgency } from '@shared-client/supplies';
import { useEffect, useState, type ReactNode } from 'react';

import type { SuppliesBoardState, SupplyItemDraft } from './useSuppliesBoard';

import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { suggestSupplyNames, type SuppliesActor } from '@/lib/supplies/suppliesClient';
import {
    ACTION_KEY,
    fill,
    supplyItemLines,
    urgencyLabel,
    type SuppliesLocale,
    type SuppliesT,
    type SupplyItemAction,
} from '@/lib/supplies/suppliesView';

/** Parts of the site's «Закупки» pages (/staff/supplies, /dashboard/supplies), in the days-off pages' style. */

export const SUPPLY_CARD = 'space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5';
const SELECT = 'min-h-11 w-full rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-sm text-[var(--text-primary)] disabled:opacity-60 sm:max-w-sm';
const TEXTAREA = 'w-full min-h-[88px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:outline-none sm:text-sm';
/** Suggestions are asked after the user stops typing for a moment. */
export const SUGGEST_DEBOUNCE_MS = 250;

export function SupplySection({ title, caption, children, action, testId }: { title: string; caption?: string; children: ReactNode; action?: ReactNode; testId?: string }) {
    return (
        <section className={SUPPLY_CARD} data-testid={testId}>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                    <h2 className="text-lg font-semibold text-[var(--text-primary)]">{title}</h2>
                    {caption && <p className="text-sm text-[var(--text-muted)]">{caption}</p>}
                </div>
                {action}
            </div>
            {children}
        </section>
    );
}

/** The branch of the list; only for a business (or a master) with more than one branch. */
export function BranchSelect({ branches, value, disabled, t, closedLabel, onSelect }: {
    branches: SupplyBranch[];
    value: string;
    disabled?: boolean;
    t: SuppliesT;
    /** The manager sees closed branches as «Центр (закрыт)». */
    closedLabel?: boolean;
    onSelect: (id: string) => void;
}) {
    if (branches.length < 2) return null;
    return (
        <label className="block space-y-2">
            <span className="block text-sm font-medium text-[var(--text-secondary)]">{t('supplies.branch')}</span>
            <select className={SELECT} value={value} disabled={disabled} data-testid="supplies-branches"
                onChange={(event) => onSelect(event.target.value)}>
                {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                        {closedLabel && !branch.isActive ? fill(t('manageSupplies.branchClosed'), { name: branch.name }) : branch.name}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** One line of the list: the name (struck through when bought), who asked, the note, marks and actions. */
export function SupplyItemRow({ item, t, locale, checklist, actions = [], disabled, onAction }: {
    item: SupplyItem;
    t: SuppliesT;
    locale: SuppliesLocale;
    /** The manager's check box: tick = «Куплено», untick = back to the list. */
    checklist?: boolean;
    actions?: SupplyItemAction[];
    disabled?: boolean;
    onAction?: (item: SupplyItem, action: SupplyItemAction) => void;
}) {
    const bought = item.status === 'bought';
    const notFound = item.status === 'not_found';
    const removed = item.status === 'removed';
    const toggle: SupplyItemAction | null = bought && actions.includes('unmark') ? 'unmark' : item.status === 'pending' && actions.includes('bought') ? 'bought' : null;
    const lines = supplyItemLines(item, t, locale);
    // The check box already says «Купил» / «Снять отметку»; the buttons list the rest.
    const buttons = checklist && toggle ? actions.filter((action) => action !== toggle) : actions;
    return (
        <li className="flex flex-wrap items-start gap-3 py-3 sm:flex-nowrap" data-testid={`supply-item-${item.id}`} data-status={item.status}>
            {checklist && (
                <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 cursor-pointer accent-[var(--ink-fill)] disabled:cursor-not-allowed"
                    checked={bought} disabled={disabled || !toggle} aria-label={item.name}
                    onChange={() => toggle && onAction?.(item, toggle)} data-testid={`supply-check-${item.id}`} />
            )}
            <div className="min-w-0 flex-1 space-y-1">
                <p className={`font-semibold ${bought || removed ? 'text-[var(--text-secondary)] line-through' : notFound ? 'text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                    {item.name}
                </p>
                {lines.map((line, index) => <p key={index} className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{line}</p>)}
                {(item.urgency !== 'none' || notFound || bought || item.carried || item.addedWhileShopping) && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {item.urgency === 'out' && <Badge size="sm" variant="danger">{urgencyLabel('out', t)}</Badge>}
                        {item.urgency === 'low' && <Badge size="sm" variant="warning">{urgencyLabel('low', t)}</Badge>}
                        {bought && <Badge size="sm" variant="success">{t('supplies.status.bought')}</Badge>}
                        {notFound && <Badge size="sm" variant="neutral">{t('supplies.status.notFound')}</Badge>}
                        {item.carried && <Badge size="sm" variant="info">{t('supplies.carried')}</Badge>}
                        {item.addedWhileShopping && <Badge size="sm" variant="accent">{t('supplies.addedNow')}</Badge>}
                    </div>
                )}
            </div>
            {buttons.length > 0 && onAction && (
                <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:justify-end" role="group" aria-label={fill(t('supplies.actions.more'), { name: item.name })}>
                    {buttons.map((action) => (
                        <Button key={action} type="button" size="sm" variant={action === 'remove' ? 'ghost' : 'outline'} disabled={disabled}
                            className={action === 'remove' ? 'text-[var(--status-danger)]' : undefined}
                            onClick={() => onAction(item, action)} data-testid={`supply-action-${action}-${item.id}`}>
                            {t(ACTION_KEY[action])}
                        </Button>
                    ))}
                </div>
            )}
        </li>
    );
}

export function SupplyList({ children, testId }: { children: ReactNode; testId?: string }) {
    return <ul className="divide-y divide-[var(--border-subtle)]" data-testid={testId}>{children}</ul>;
}

/** The result of the last write, the refusal, and «Удалено: … Отменить» right after a removal. */
export function SupplyFeedback({ board }: { board: SuppliesBoardState }) {
    const { t, notice, error, lastRemoved } = board;
    if (!notice && !error && !lastRemoved) return <div aria-live="polite" />;
    return (
        <div aria-live="polite" className="space-y-2">
            {notice && <p role="status" className="text-sm font-semibold text-[var(--status-success)]" data-testid="supplies-notice">{notice}</p>}
            {error && <AlertBanner variant="warning" message={error} compact />}
            {lastRemoved && (
                <AlertBanner variant="info" compact message={fill(t('supplies.removedToast'), { name: lastRemoved.name })}
                    action={<Button type="button" size="sm" variant="secondary" onClick={board.undoRemove} data-testid="supplies-undo">{t('supplies.undo')}</Button>} />
            )}
        </div>
    );
}

function useDebounced(value: string, delay: number): string {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(value), delay);
        return () => clearTimeout(timer);
    }, [value, delay]);
    return debounced;
}

const EMPTY: SupplyItemDraft = { name: '', qty: '', note: '', urgency: 'none' };

/**
 * Add or edit one item: the name (with names this business bought before, while adding), the urgency
 * «Закончилось / Заканчивается / Не срочно», the quantity and a note.
 */
export function SupplyItemDialog({ board, actor }: { board: SuppliesBoardState; actor: SuppliesActor }) {
    const { t, form, busy, data, error } = board;
    const open = form !== null;
    const item = form?.item ?? null;
    const branchId = data?.branchId ?? '';
    const [draft, setDraft] = useState<SupplyItemDraft>(EMPTY);
    const [touched, setTouched] = useState(false);
    const [names, setNames] = useState<string[]>([]);
    const [openedFor, setOpenedFor] = useState<{ open: boolean; item: SupplyItem | null }>({ open: false, item: null });

    // A fresh draft each time the dialog opens (or opens for another item).
    if (openedFor.open !== open || openedFor.item !== item) {
        setOpenedFor({ open, item });
        if (open) {
            setTouched(false);
            setNames([]);
            setDraft(item ? { name: item.name, qty: item.qty ?? '', note: item.note ?? '', urgency: item.urgency } : EMPTY);
        }
    }

    const query = useDebounced(draft.name.trim(), SUGGEST_DEBOUNCE_MS);
    useEffect(() => {
        if (!open || item || !query || !branchId) return undefined;
        let active = true;
        void suggestSupplyNames(actor, branchId, query).then((found) => {
            if (active) setNames(found);
        });
        return () => { active = false; };
    }, [actor, branchId, item, open, query]);

    const name = draft.name.trim();
    const shown = (query ? names : [])
        .filter((value) => value.toLowerCase() !== name.toLowerCase())
        .slice(0, SUPPLY_LIMITS.suggestionsMax);
    const submit = () => {
        setTouched(true);
        if (!name) return;
        board.submitForm({ ...draft, name, qty: draft.qty.trim(), note: draft.note.trim() });
    };

    return (
        <Dialog
            open={open}
            onClose={() => { if (!busy) board.closeForm(); }}
            title={item ? t('supplies.form.editTitle') : t('supplies.form.addTitle')}
            size="sm"
            footer={
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="secondary" disabled={busy} onClick={board.closeForm}>{t('common.cancel')}</Button>
                    <Button type="submit" form="supply-item-form" disabled={busy} isLoading={busy} data-testid="supply-form-submit">
                        {item ? t('supplies.form.save') : t('supplies.form.add')}
                    </Button>
                </div>
            }
        >
            <form id="supply-item-form" className="space-y-4" noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
                <div className="space-y-2">
                    <Input label={t('supplies.form.name')} value={draft.name} maxLength={SUPPLY_LIMITS.nameMax} required autoFocus={!item}
                        placeholder={t('supplies.form.namePlaceholder')} autoComplete="off"
                        error={touched && !name ? t('supplies.form.nameRequired') : undefined}
                        onChange={(event) => setDraft({ ...draft, name: event.target.value })} data-testid="supply-form-name" />
                    {shown.length > 0 && (
                        <div className="space-y-1.5">
                            <p className="text-sm text-[var(--text-secondary)]">{t('supplies.form.suggestions')}</p>
                            <div className="flex flex-wrap gap-2" data-testid="supply-form-suggestions">
                                {shown.map((value) => (
                                    <Button key={value} type="button" size="sm" variant="outline" onClick={() => setDraft({ ...draft, name: value })}>{value}</Button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
                <div className="space-y-2">
                    <p className="text-sm font-medium text-[var(--text-secondary)]">{t('supplies.form.urgency')}</p>
                    <SegmentedControl<SupplyUrgency>
                        ariaLabel={t('supplies.form.urgency')}
                        value={draft.urgency}
                        fullWidth
                        wrap
                        onChange={(urgency) => setDraft({ ...draft, urgency })}
                        options={SUPPLY_URGENCIES.map((value) => ({ value, label: urgencyLabel(value, t) }))}
                    />
                </div>
                <Input label={t('supplies.form.qty')} value={draft.qty} maxLength={SUPPLY_LIMITS.qtyMax} placeholder={t('supplies.form.qtyPlaceholder')}
                    onChange={(event) => setDraft({ ...draft, qty: event.target.value })} data-testid="supply-form-qty" />
                <label className="block space-y-1.5">
                    <span className="type-caption block font-medium text-[var(--text-secondary)]">{t('supplies.form.note')}</span>
                    <textarea className={TEXTAREA} value={draft.note} maxLength={SUPPLY_LIMITS.noteMax} placeholder={t('supplies.form.notePlaceholder')}
                        onChange={(event) => setDraft({ ...draft, note: event.target.value })} data-testid="supply-form-note" />
                </label>
                {error && <AlertBanner variant="warning" message={error} compact />}
            </form>
        </Dialog>
    );
}

/** «"Перчатки" уже в списке — отметить, что вам это тоже нужно?» after a 409 supply_duplicate. */
export function SupplyDuplicateDialog({ board }: { board: SuppliesBoardState }) {
    const { t, duplicate, busy } = board;
    return (
        <ConfirmDialog
            open={duplicate !== null}
            onClose={board.cancelDuplicate}
            onConfirm={board.confirmDuplicate}
            title={duplicate ? fill(t('supplies.duplicateTitle'), { name: duplicate.item.name }) : ''}
            message={t('supplies.duplicateBody')}
            confirmLabel={t('supplies.actions.also')}
            cancelLabel={t('common.cancel')}
            isLoading={busy}
        />
    );
}
