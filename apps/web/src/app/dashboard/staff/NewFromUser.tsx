'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { logDebug, logWarn } from '@/lib/log';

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
        if (!normalizedQuery) {
            setResults([]);
            setSelectedUserId('');
            setHasSearched(false);
            setErr({ kind: 'empty_query' });
            return;
        }
        setLoading(true);
        setErr(null);
        setHasSearched(true);
        try {
            const res = await fetch('/api/users/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ q: normalizedQuery }),
            });
            const j = await res.json();
            if (!j.ok) {
                setErr({ kind: 'request', message: j.error ?? 'search_failed' });
                setResults([]);
            } else {
                setResults(j.items ?? []);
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

        const data = j.data ?? {};
        if (data.schedule_initialized !== undefined) {
            logDebug('StaffCreation', 'Schedule initialization result', {
                success: data.schedule_initialized,
                daysCreated: data.schedule_days_created,
                error: data.schedule_error,
            });
            if (!data.schedule_initialized) {
                logWarn('StaffCreation', 'Schedule was NOT initialized', {
                    error: data.schedule_error,
                });
            }
        } else {
            logWarn('StaffCreation', 'No schedule initialization info in response');
        }

        setInvitation(data.status === 'already_staff' ? 'already_staff' : 'pending');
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
                <AlertBanner
                    variant="warning"
                    title={t('staff.new.manualOverride.title', 'Ручное добавление сотрудника')}
                    message={t('staff.new.manualOverride.message', 'Основной безопасный сценарий — человек сам отправляет заявку на доступ к бизнесу. Здесь можно пригласить человека по его аккаунту: карточка свяжется с аккаунтом, только когда он примет приглашение в личном кабинете.')}
                />
            )}
            {err ? <AlertBanner variant="danger" message={err.kind === 'empty_query'
                ? t('staff.new.table.empty.enterQuery', 'Введите запрос и нажмите «Найти», чтобы увидеть пользователей.')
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
                <label className="block text-sm font-medium text-[var(--text-secondary)]">
                    {t('staff.new.search.label', 'Поиск пользователя')}{' '}
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('staff.new.search.hint', 'Точный телефон или e-mail')}
                    </span>
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <input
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

                <div className="mt-2 max-h-72 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-raised)]">
                    <table className="min-w-full text-sm">
                        <thead className="bg-[var(--surface-raised)] text-left text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            <tr>
                                <th className="w-10 px-3 py-2">
                                    {t('staff.new.table.number', '#')}
                                </th>
                                <th className="px-3 py-2">
                                    {t('staff.new.table.name', 'Имя')}
                                </th>
                                <th className="px-3 py-2">
                                    {t('staff.new.table.email', 'Email')}
                                </th>
                                <th className="px-3 py-2">
                                    {t('staff.new.table.phone', 'Телефон')}
                                </th>
                                <th className="w-24 px-3 py-2 text-center">
                                    {t('staff.new.table.select', 'Выбрать')}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {results.map((u, i) => (
                                <tr
                                    key={u.id}
                                    className="border-t border-[var(--border-subtle)] bg-[var(--surface-card)] last:border-b"
                                >
                                    <td className="px-3 py-2 text-xs text-[var(--text-muted)]">
                                        {i + 1}
                                    </td>
                                    <td className="px-3 py-2 text-sm text-[var(--text-primary)]">
                                        {u.full_name}
                                    </td>
                                    <td className="px-3 py-2 text-sm text-[var(--text-secondary)]">
                                        {u.email ?? '—'}
                                    </td>
                                    <td className="px-3 py-2 text-sm text-[var(--text-secondary)]">
                                        {u.phone ?? '—'}
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                        <input
                                            type="radio"
                                            name="pick"
                                            checked={selectedUserId === u.id}
                                            onChange={() => setSelectedUserId(u.id)}
                                            className="h-4 w-4 border-[var(--border-default)] text-[var(--accent-text)] focus:ring-[var(--focus-ring)]"
                                        />
                                    </td>
                                </tr>
                            ))}
                            {results.length === 0 && (
                                <tr>
                                    <td
                                        className="px-3 py-6 text-center text-sm text-[var(--text-muted)]"
                                        colSpan={5}
                                    >
                                        {hasSearched
                                            ? t(
                                                  'staff.new.table.empty.noResults',
                                                  'Ничего не найдено. Попробуйте изменить запрос.',
                                              )
                                            : t(
                                                  'staff.new.table.empty.enterQuery',
                                                  'Введите запрос и нажмите «Найти», чтобы увидеть пользователей.',
                                              )}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {linkStaff ? (
                <div className="flex justify-end">
                    <button
                        onClick={createStaff}
                        className="rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-semibold text-[var(--on-ink)] shadow-sm transition hover:bg-[var(--ink-fill-pressed)]"
                    >
                        {t('staff.new.link.submit', 'Отправить приглашение')}
                    </button>
                </div>
            ) : (
            <div className="grid gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:grid-cols-3">
                <div>
                    <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
                        {t('staff.new.branch.label', 'Филиал')}
                    </label>
                    <select
                        className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                        value={branchId}
                        onChange={(e) => setBranchId(e.target.value)}
                    >
                        {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                                {b.name}
                            </option>
                        ))}
                    </select>
                </div>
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
                    <button
                        onClick={createStaff}
                        className="w-full rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-semibold text-[var(--on-ink)] shadow-sm transition hover:bg-[var(--ink-fill-pressed)] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {t('staff.new.create.button', 'Добавить сотрудника')}
                    </button>
                </div>
            </div>
            )}
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </div>
    );
}



