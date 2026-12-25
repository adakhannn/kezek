'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { pagesChanged } from '@/lib/pagesChanged';

type Branch = { id: string; name: string };
type FoundUser = {
    id: string;
    email: string | null;
    phone: string | null;
    full_name: string;
};

type SearchError = { kind: 'empty_query' } | { kind: 'request'; message: string };

/**
 * Invites an account by its exact phone or e-mail (API-06). With `linkStaff` the invitation is for
 * that existing card without an account (a master added by name): accepting links that card.
 */
export default function NewFromUser({ branches, linkStaff }: { branches: Branch[]; linkStaff?: { id: string; name: string } }) {
    const { t } = useLanguage();
    const r = useRouter();
    const toast = useToast();

    const searchId = useId();
    const [q, setQ] = useState('');
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<FoundUser[]>([]);
    const [selectedUserId, setSelectedUserId] = useState('');
    const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
    const [isActive, setIsActive] = useState(true);
    const [err, setErr] = useState<SearchError | null>(null);
    const [hasSearched, setHasSearched] = useState(false);
    // API-06: the account is invited; the card is linked only after the person accepts.
    const [invitation, setInvitation] = useState<'pending' | 'already_staff' | null>(null);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function doSearch(query: string) {
        const normalizedQuery = query.trim();
        // The person chosen in the former search is not in the new one.
        setResults([]);
        setSelectedUserId('');
        setHasSearched(false);
        setInvitation(null);
        if (!normalizedQuery) {
            setErr({ kind: 'empty_query' });
            return;
        }
        setLoading(true);
        setErr(null);
        try {
            const res = await fetch('/api/users/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ q: normalizedQuery }),
            });
            const j = await res.json();
            if (!j.ok) {
                setErr({ kind: 'request', message: j.error ?? 'search_failed' });
            } else {
                const found: FoundUser[] = j.items ?? [];
                setResults(found);
                // An exact phone or e-mail finds one person: there is nobody to choose between.
                if (found.length === 1) setSelectedUserId(found[0].id);
                setHasSearched(true);
            }
        } catch (e: unknown) {
            setErr({ kind: 'request', message: e instanceof Error ? e.message : String(e) });
        } finally {
            setLoading(false);
        }
    }

    async function createStaff() {
        if (!selectedUserId) {
            toast.showError(t('staff.new.errors.selectUser', 'Выберите пользователя'));
            return;
        }
        if (!branchId && !linkStaff) {
            toast.showError(t('staff.new.errors.selectBranch', 'Выберите филиал'));
            return;
        }

        const res = await fetch('/api/staff/create-from-user', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(linkStaff
                ? { user_id: selectedUserId, staff_id: linkStaff.id }
                : { user_id: selectedUserId, branch_id: branchId, is_active: isActive }),
        });
        const j = await res.json();
        const upgradeNeeded = planUpgradeFromPayload(j);
        if (upgradeNeeded) {
            setUpgrade(upgradeNeeded);
            return;
        }
        if (!j.ok) {
            toast.showError(
                j.error ?? t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'),
            );
            return;
        }

        setInvitation(j.data?.status === 'already_staff' ? 'already_staff' : 'pending');
        pagesChanged();
        // Sent: the form is ready for the next person.
        setQ('');
        setResults([]);
        setSelectedUserId('');
        setHasSearched(false);
    }

    return (
        <div className="space-y-6">
            {linkStaff ? (
                <AlertBanner
                    variant="info"
                    title={t('staff.new.link.title', 'Связать карточку «{name}» с аккаунтом').replace('{name}', linkStaff.name)}
                    message={t('staff.new.link.hint', 'Найдите человека по точному телефону или e-mail и отправьте приглашение. Карточка свяжется с аккаунтом, когда он его примет.')}
                />
            ) : (
                <p className="text-sm text-[var(--text-secondary)]">
                    {t('staff.new.byAccount.hint', 'Найдите человека по точному телефону или e-mail и отправьте приглашение. В команде он появится, когда примет его в личном кабинете.')}
                </p>
            )}
            {err ? <AlertBanner variant="danger" message={err.kind === 'empty_query'
                ? t('staff.new.table.empty.enterQuery', 'Введите телефон или e-mail и нажмите «Найти».')
                : err.message} /> : null}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}

            {invitation ? (
                <AlertBanner
                    variant="success"
                    message={invitation === 'pending'
                        ? t('staff.new.invitation.sent', 'Приглашение отправлено. Сотрудник появится в команде после подтверждения.')
                        : t('staff.new.invitation.alreadyInTeam', 'Этот пользователь уже в команде бизнеса.')}
                    action={
                        <button
                            type="button"
                            onClick={() => r.push('/dashboard/staff')}
                            className="rounded-lg bg-[var(--ink-fill)] px-3 py-1.5 text-sm font-medium text-[var(--on-ink)] hover:bg-[var(--ink-fill-pressed)]"
                        >
                            {t('staff.new.invitation.toList', 'К списку сотрудников')}
                        </button>
                    }
                />
            ) : null}

            <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
                <label htmlFor={searchId} className="block text-sm font-medium text-[var(--text-secondary)]">
                    {t('staff.new.search.label', 'Поиск пользователя')}{' '}
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('staff.new.search.hint', 'Точный телефон или e-mail')}
                    </span>
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                        id={searchId}
                        className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                        value={q}
                        onChange={(e) => setQ(e.target.value)}
                        placeholder={t(
                            'staff.new.search.placeholder',
                            'Например: +996 555 123 456 или name@mail.com',
                        )}
                    />
                    <button
                        onClick={() => doSearch(q)}
                        className="inline-flex items-center justify-center rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-medium text-[var(--on-ink)] shadow-sm transition hover:bg-[var(--ink-fill-pressed)] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={loading}
                    >
                        {loading
                            ? t('staff.new.search.searching', 'Ищем…')
                            : t('staff.new.search.button', 'Найти')}
                    </button>
                </div>

                {results.length > 0 ? (
                    <ul className="space-y-2" data-testid="staff-new-results">
                        {results.map((u) => (
                            <li key={u.id}>
                                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[var(--border-subtle)] px-3 py-2 hover:bg-[var(--surface-raised)]">
                                    <input
                                        type="radio"
                                        name="pick"
                                        checked={selectedUserId === u.id}
                                        onChange={() => setSelectedUserId(u.id)}
                                        className="h-4 w-4 shrink-0 border-[var(--border-default)] text-[var(--accent-text)] focus:ring-[var(--focus-ring)]"
                                    />
                                    <span className="min-w-0">
                                        <span className="block break-words text-sm font-medium text-[var(--text-primary)]">{u.full_name}</span>
                                        <span className="block break-all text-xs text-[var(--text-muted)]">{[u.phone, u.email].filter(Boolean).join(' · ') || '—'}</span>
                                    </span>
                                </label>
                            </li>
                        ))}
                    </ul>
                ) : hasSearched ? (
                    <p role="status" className="text-sm text-[var(--text-muted)]">
                        {t('staff.new.table.empty.noResults', 'Никого не нашли. Проверьте телефон или e-mail: человек должен быть зарегистрирован в Kezek.')}
                    </p>
                ) : null}
            </div>

            {/* The rest of the form is for the person found. */}
            {results.length === 0 ? null : linkStaff ? (
                <div className="flex justify-end">
                    <Button type="button" onClick={createStaff}>{t('staff.new.link.submit', 'Отправить приглашение')}</Button>
                </div>
            ) : (
                <div className="grid gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:grid-cols-3">
                    <label className="block text-sm font-medium text-[var(--text-secondary)]">
                        {t('staff.new.branch.label', 'Филиал')}
                        <select
                            className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                            value={branchId}
                            onChange={(e) => setBranchId(e.target.value)}
                        >
                            {branches.map((b) => (
                                <option key={b.id} value={b.id}>
                                    {b.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="mt-2 flex items-center gap-2 text-sm text-[var(--text-secondary)] sm:mt-7">
                        <input
                            id="is_active"
                            type="checkbox"
                            checked={isActive}
                            onChange={(e) => setIsActive(e.target.checked)}
                            className="h-4 w-4 rounded border-[var(--border-default)] text-[var(--accent-text)] focus:ring-[var(--focus-ring)]"
                        />
                        <span>
                            {t('staff.new.active.label', 'Активен (доступен для записи)')}
                        </span>
                    </label>
                    <div className="flex items-end">
                        <Button type="button" className="w-full" onClick={createStaff}>{t('staff.new.link.submit', 'Отправить приглашение')}</Button>
                    </div>
                </div>
            )}
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </div>
    );
}



