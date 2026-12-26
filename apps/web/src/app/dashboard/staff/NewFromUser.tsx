'use client';

import { useId, useState } from 'react';

import { NewCardSetupFields, useNewCardSetup, type NewCard } from './NewCardSetup';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import type { CardBranch, NewCardSetup } from '@/lib/newCardSetup';
import { pagesChanged } from '@/lib/pagesChanged';

type FoundUser = {
    id: string;
    email: string | null;
    phone: string | null;
    full_name: string;
};

/**
 * Invites an account by its exact phone or e-mail (API-06). With `linkStaff` the invitation is for
 * that existing card without an account (a master added by name): accepting links that card.
 */
export default function NewFromUser({ branches, linkStaff, onCreated }: {
    branches: CardBranch[];
    linkStaff?: { id: string; name: string };
    onCreated: (card: NewCard) => void;
}) {
    const { t } = useLanguage();
    const searchId = useId();
    const [q, setQ] = useState('');
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<FoundUser[]>([]);
    const [selectedUserId, setSelectedUserId] = useState('');
    const setup = useNewCardSetup(branches);
    /** 'empty': nothing was typed; else the words of the server. */
    const [searchError, setSearchError] = useState<'empty' | { message: string } | null>(null);
    const [hasSearched, setHasSearched] = useState(false);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [inTeam, setInTeam] = useState(false);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function doSearch(event: React.FormEvent) {
        event.preventDefault();
        const query = q.trim();
        // The person chosen in the former search is not in the new one.
        setResults([]);
        setSelectedUserId('');
        setHasSearched(false);
        setInTeam(false);
        setError(null);
        if (!query) {
            setSearchError('empty');
            return;
        }
        setLoading(true);
        setSearchError(null);
        try {
            const res = await fetch('/api/users/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ q: query }),
            });
            const j = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; items?: FoundUser[] } | null;
            if (!j?.ok) {
                setSearchError({ message: j?.message || t('staff.new.errors.searchFailed') });
                return;
            }
            const found = j.items ?? [];
            setResults(found);
            // An exact phone or e-mail finds one person: there is nobody to choose between.
            if (found.length === 1) setSelectedUserId(found[0].id);
            setHasSearched(true);
        } catch {
            setSearchError({ message: t('staff.new.errors.searchFailed') });
        } finally {
            setLoading(false);
        }
    }

    async function invite() {
        setError(null);
        setInTeam(false);
        const person = results.find(({ id }) => id === selectedUserId);
        if (!person) {
            setError(t('staff.new.errors.selectUser', 'Выберите пользователя'));
            return;
        }
        setSending(true);
        try {
            const res = await fetch('/api/staff/create-from-user', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(linkStaff
                    ? { user_id: person.id, staff_id: linkStaff.id }
                    : { user_id: person.id, is_active: true, ...setup.request }),
            });
            const j = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; data?: { id: string; status: string } & NewCardSetup } | null;
            const upgradeNeeded = planUpgradeFromPayload(j);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!j?.ok || !j.data) {
                setError(j?.message || t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'));
                return;
            }
            if (j.data.status === 'already_staff') {
                setInTeam(true);
                return;
            }
            onCreated({
                id: j.data.id,
                title: t('staff.new.invitation.sent').replace('{name}', () => person.full_name),
                text: t('staff.new.invitation.sentText'),
                setup: linkStaff ? null : j.data,
            });
            pagesChanged();
        } catch {
            setError(t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'));
        } finally {
            setSending(false);
        }
    }

    return (
        <div className="space-y-4">
            {linkStaff ? (
                <AlertBanner
                    variant="info"
                    title={t('staff.new.link.title', 'Связать карточку «{name}» с аккаунтом').replace('{name}', () => linkStaff.name)}
                    message={t('staff.new.link.hint', 'Найдите человека по точному телефону или e-mail и отправьте приглашение. Карточка свяжется с аккаунтом, когда он его примет.')}
                />
            ) : (
                <p className="text-sm text-[var(--text-secondary)]">
                    {t('staff.new.byAccount.hint', 'Найдите человека по точному телефону или e-mail и отправьте приглашение.')}
                </p>
            )}

            <form noValidate onSubmit={doSearch} className="space-y-3">
                <label htmlFor={searchId} className="block text-sm font-medium text-[var(--text-secondary)]">
                    {t('staff.new.search.label', 'Поиск пользователя')}{' '}
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('staff.new.search.hint', 'Точный телефон или e-mail')}
                    </span>
                </label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                    <Input
                        id={searchId}
                        value={q}
                        onChange={(e) => { setQ(e.target.value); setSearchError(null); }}
                        placeholder={t('staff.new.search.placeholder', 'Например: +996 555 123 456 или name@mail.com')}
                        autoComplete="off"
                    />
                    <Button type="submit" variant="outline" disabled={loading} isLoading={loading}>
                        {loading ? t('staff.new.search.searching', 'Ищем…') : t('staff.new.search.button', 'Найти')}
                    </Button>
                </div>
                {searchError ? (
                    <AlertBanner
                        variant="danger"
                        compact
                        message={searchError === 'empty' ? t('staff.new.table.empty.enterQuery', 'Введите телефон или e-mail и нажмите «Найти».') : searchError.message}
                    />
                ) : null}
            </form>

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
                                    className="h-5 w-5 shrink-0 border-[var(--border-default)]"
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
                    {t('staff.new.table.empty.noResults', 'Никого не нашли. Проверьте телефон или e-mail: человек должен быть зарегистрирован в Kelchi.')}
                </p>
            ) : null}

            {/* The rest of the form is for the person found. */}
            {results.length > 0 ? (
                <>
                    {linkStaff ? null : <NewCardSetupFields branches={branches} setup={setup} disabled={sending} />}
                    {inTeam ? <AlertBanner variant="info" compact message={t('staff.new.invitation.alreadyInTeam', 'Этот пользователь уже в команде бизнеса.')} /> : null}
                    {error ? <AlertBanner variant="danger" compact message={error} /> : null}
                    {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}
                    <Button type="button" onClick={() => void invite()} disabled={sending} isLoading={sending}>{t('staff.new.link.submit', 'Отправить приглашение')}</Button>
                </>
            ) : null}
        </div>
    );
}
