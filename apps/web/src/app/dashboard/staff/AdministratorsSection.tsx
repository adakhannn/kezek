'use client';

import { formatVisitDate } from '@shared-client/visitFormat';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import type { AdministratorPerson, AdministratorsView } from '@/lib/administrator/team';

type Branch = { id: string; name: string };
type Access = { all: boolean; ids: string[] };
const CARD = 'rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]';
const NOTE = 'break-words text-sm text-[var(--text-secondary)]';
const TEXT = 'break-words text-[15px] font-medium text-[var(--text-primary)]';

/** Which branches: all of them, new ones included, or the ticked ones. */
function BranchAccess({ branches, value, onChange, disabled }: { branches: Branch[]; value: Access; onChange: (next: Access) => void; disabled: boolean }) {
    const { t } = useLanguage();
    const option = 'flex min-h-11 items-center gap-3 text-[15px] text-[var(--text-primary)]';
    return (
        <fieldset className="space-y-1" disabled={disabled}>
            <legend className="text-sm font-medium text-[var(--text-secondary)]">{t('administrators.where')}</legend>
            <label className={option}>
                <input type="radio" className="h-5 w-5" checked={value.all} onChange={() => onChange({ ...value, all: true })} />
                {t('administrators.allBranches')}
            </label>
            <label className={option}>
                <input type="radio" className="h-5 w-5" checked={!value.all} onChange={() => onChange({ ...value, all: false })} />
                {t('administrators.onlyListed')}
            </label>
            {value.all ? null : branches.map((branch) => (
                <label key={branch.id} className={`${option} pl-8`}>
                    <input
                        type="checkbox"
                        className="h-5 w-5"
                        checked={value.ids.includes(branch.id)}
                        onChange={() => onChange({ all: false, ids: value.ids.includes(branch.id) ? value.ids.filter((id) => id !== branch.id) : [...value.ids, branch.id] })}
                    />
                    <span className="min-w-0 break-words">{branch.name}</span>
                </label>
            ))}
        </fieldset>
    );
}

/**
 * «Администраторы» of «Сотрудники», for the owner only (docs/ADMINISTRATOR.md): who they are and where they work, the one-time
 * links that wait, and the last changes. `view: null`: it could not be loaded, and the page says so instead of «none».
 */
export function AdministratorsSection({ view, branches, timeZone }: { view: AdministratorsView | null; branches: Branch[]; timeZone: string }) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [inviting, setInviting] = useState(false);
    const [target, setTarget] = useState('');
    const [access, setAccess] = useState<Access>({ all: true, ids: [] });
    const [link, setLink] = useState<{ url: string; until: string; forName: string | null } | null>(null);
    const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
    const [editing, setEditing] = useState<{ userId: string; access: Access } | null>(null);
    const [removing, setRemoving] = useState<AdministratorPerson | null>(null);

    const date = (iso: string) => formatVisitDate(iso, locale, timeZone);
    const where = (all: boolean, ids: string[] | null) => all ? t('administrators.allBranches')
        : branches.filter(({ id }) => ids?.includes(id)).map(({ name }) => name).join(', ') || t('administrators.noBranches');
    const nameOf = (name: string | null) => name || t('administrators.noName');

    /** One command; a refusal is shown, and the page shows the server's state after it either way. */
    async function send<T>(key: string, method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<T | null> {
        setBusy(key);
        setError(null);
        try {
            const response = await fetch(`/api/dashboard/administrators${path}`, {
                method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
            });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string; data?: T } | null;
            router.refresh();
            if (response.ok && json?.ok) return json.data ?? null;
            setError(json?.message || t('administrators.failed'));
        } catch {
            setError(t('administrators.failed'));
        } finally {
            setBusy(null);
        }
        return null;
    }
    const complete = (value: Access) => {
        if (value.all || value.ids.length > 0) return true;
        setError(t('administrators.pickBranch'));
        return false;
    };
    const rights = (value: Access) => ({ all_branches: value.all, branch_ids: value.all ? [] : value.ids });

    async function createLink() {
        if (!complete(access)) return;
        const member = view?.team.find(({ user_id }) => user_id === target);
        const made = await send<{ link: string; expires_at: string }>('invite', 'POST', '/invitations', { ...rights(access), user_id: target || null });
        if (!made) return;
        setLink({ url: made.link, until: made.expires_at, forName: member ? nameOf(member.name) : null });
        setCopied(null);
        setInviting(false);
        setTarget('');
        setAccess({ all: true, ids: [] });
    }
    async function copy() {
        if (!link) return;
        try {
            await navigator.clipboard.writeText(link.url);
            setCopied('yes');
        } catch {
            setCopied('no');
        }
    }
    async function saveBranches() {
        if (!editing || !complete(editing.access)) return;
        if (await send('change', 'PATCH', `/${editing.userId}`, rights(editing.access))) setEditing(null);
    }

    return (
        <section className="space-y-4" aria-labelledby="administrators-title" data-testid="administrators">
            <div className="space-y-1">
                <h2 id="administrators-title" className="type-section-title text-[var(--text-primary)]">{t('administrators.title')}</h2>
                <p className={NOTE}>{t('administrators.hint')}</p>
                <p className={NOTE}>{t('administrators.limits')}</p>
            </div>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {!view ? <AlertBanner variant="warning" message={t('administrators.loadError')} /> : (
                <>
                    {view.administrators.length === 0 ? <p className={NOTE}>{t('administrators.empty')}</p> : (
                        <ul className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
                            {view.administrators.map((person) => (
                                <li key={person.user_id} className="space-y-3 px-4 py-3" data-testid="administrator-row">
                                    <div>
                                        <p className={TEXT}>{nameOf(person.name)}</p>
                                        <p className={NOTE}>{[person.contact, person.since ? t('administrators.since').replace('{date}', date(person.since)) : null, person.is_master ? t('administrators.isMaster') : null].filter(Boolean).join(' · ')}</p>
                                        <p className={NOTE}>{where(person.all_branches, person.branch_ids)}</p>
                                        {person.phones_30d > 0 ? <p className={NOTE}>{t('administrators.phones').replace('{count}', String(person.phones_30d))}</p> : null}
                                        {person.clients_30d > 0 ? <p className={NOTE}>{t('administrators.clients').replace('{count}', String(person.clients_30d))}</p> : null}
                                    </div>
                                    {editing?.userId === person.user_id ? (
                                        <div className="space-y-3">
                                            <BranchAccess branches={branches} value={editing.access} disabled={busy !== null} onChange={(next) => setEditing({ userId: person.user_id, access: next })} />
                                            <div className="flex flex-wrap gap-2">
                                                <Button type="button" isLoading={busy === 'change'} disabled={busy !== null} onClick={() => void saveBranches()}>{t('administrators.save')}</Button>
                                                <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setEditing(null)}>{t('administrators.cancel')}</Button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="flex flex-wrap gap-2">
                                            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => { setError(null); setEditing({ userId: person.user_id, access: { all: person.all_branches, ids: person.branch_ids } }); }}>{t('administrators.change')}</Button>
                                            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setRemoving(person)}>{t('administrators.remove')}</Button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}

                    {link ? (
                        <div className={`${CARD} space-y-3 p-4`} data-testid="administrator-link">
                            <h3 className={TEXT}>{t('administrators.linkTitle')}</h3>
                            <p className={NOTE}>{t('administrators.linkHint').replace('{date}', date(link.until))}</p>
                            {link.forName ? <p className={NOTE}>{t('administrators.linkForTeam').replace('{name}', () => link.forName ?? '')}</p> : null}
                            <Input label={t('administrators.link')} value={link.url} readOnly onFocus={(event) => event.target.select()} />
                            <Button type="button" onClick={() => void copy()}>{t(copied === 'yes' ? 'administrators.copied' : 'administrators.copy')}</Button>
                            {copied === 'no' ? <p role="alert" className={NOTE}>{t('administrators.copyFailed')}</p> : null}
                        </div>
                    ) : null}

                    {inviting ? (
                        <div className={`${CARD} space-y-4 p-4`} data-testid="administrator-invite-form">
                            <h3 className={TEXT}>{t('administrators.invite')}</h3>
                            <Select label={t('administrators.who')} value={target} disabled={busy !== null} onChange={(event) => setTarget(event.target.value)}>
                                <option value="">{t('administrators.newPerson')}</option>
                                {view.team.map((member) => <option key={member.user_id} value={member.user_id}>{member.dismissed ? t('administrators.dismissed').replace('{name}', () => nameOf(member.name)) : nameOf(member.name)}</option>)}
                            </Select>
                            <BranchAccess branches={branches} value={access} onChange={setAccess} disabled={busy !== null} />
                            <div className="flex flex-wrap gap-2">
                                <Button type="button" isLoading={busy === 'invite'} disabled={busy !== null} onClick={() => void createLink()}>{t('administrators.createLink')}</Button>
                                <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setInviting(false)}>{t('administrators.cancel')}</Button>
                            </div>
                        </div>
                    ) : <Button type="button" variant="outline" onClick={() => { setError(null); setLink(null); setInviting(true); }}>{t('administrators.invite')}</Button>}

                    {view.invitations.length > 0 ? (
                        <div className="space-y-2">
                            <h3 className={TEXT}>{t('administrators.pending')}</h3>
                            <ul className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
                                {view.invitations.map((item) => (
                                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                                        <div className="min-w-0">
                                            <p className={TEXT}>{item.for_team ? nameOf(item.target_name) : t('administrators.newPerson')}</p>
                                            <p className={NOTE}>{[where(item.all_branches, item.branch_ids), t('administrators.until').replace('{date}', date(item.expires_at))].join(' · ')}</p>
                                        </div>
                                        <Button type="button" variant="ghost" isLoading={busy === item.id} disabled={busy !== null} onClick={() => { setLink(null); void send(item.id, 'DELETE', `/invitations/${item.id}`); }}>{t('administrators.revoke')}</Button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ) : null}

                    {view.log.length > 0 ? (
                        <details className={CARD}>
                            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[15px] font-medium text-[var(--text-primary)]">{t('administrators.log')}</summary>
                            <ul className="divide-y divide-[var(--border-subtle)]">
                                {view.log.map((item) => (
                                    <li key={`${item.at}:${item.action}:${item.target_name ?? ''}`} className="px-4 py-3">
                                        <p className="text-[15px] text-[var(--text-primary)]">{t(`administrators.log.${item.action}`)}</p>
                                        <p className={NOTE}>{[date(item.at), ...new Set([item.actor_name, item.target_name])].filter(Boolean).join(' · ')}</p>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    ) : null}
                </>
            )}
            <ConfirmDialog
                open={removing !== null}
                onClose={() => setRemoving(null)}
                onConfirm={async () => {
                    if (removing) await send('remove', 'DELETE', `/${removing.user_id}`);
                    setRemoving(null);
                }}
                title={t('administrators.removeTitle')}
                description={removing ? t('administrators.removeText').replace('{name}', () => nameOf(removing.name)) : undefined}
                confirmLabel={t('administrators.remove')}
                cancelLabel={t('administrators.cancel')}
                confirmVariant="danger"
                isLoading={busy === 'remove'}
            />
        </section>
    );
}
