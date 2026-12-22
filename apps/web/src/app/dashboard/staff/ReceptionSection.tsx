'use client';

import { formatVisitDate, formatVisitWhen } from '@shared-client/visitFormat';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import type { DeskOverview } from '@/lib/reception/ownerHttp';

const CARD = 'rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]';
const NOTE = 'break-words text-sm text-[var(--text-secondary)]';
const TEXT = 'break-words text-[15px] font-medium text-[var(--text-primary)]';

type Send = <T>(key: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: object) => Promise<T | null>;
type Asking = { title: string; text: string; confirm: string; run: () => Promise<unknown> };

/** «Ресепшен» of «Сотрудники», for the owner only (docs/RECEPTION_DESK.md): the shared laptops, who works at them, and their PINs, which nobody sees. */
export function ReceptionSection({ view, timeZone }: { view: DeskOverview | 'failed'; timeZone: string }) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [asking, setAsking] = useState<Asking | null>(null);
    const nameOf = (name: string | null) => name || t('administrators.noName');
    const when = (iso: string) => formatVisitWhen(iso, null, locale, timeZone);

    /** One command; a refusal is shown, and the page shows the server's state after it either way. */
    const send: Send = async <T,>(key: string, method: string, path: string, body?: object) => {
        setBusy(key);
        setError(null);
        try {
            const response = await fetch(`/api/dashboard/reception${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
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
    };

    return (
        <section className="space-y-4" aria-labelledby="reception-title" data-testid="reception-owner">
            <div className="space-y-1">
                <h2 id="reception-title" className="type-section-title text-[var(--text-primary)]">{t('receptionOwner.title')}</h2>
                <p className={NOTE}>{t('receptionOwner.hint')}</p>
                <p className={NOTE}>{t('receptionOwner.limits')}</p>
            </div>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {view === 'failed' ? <AlertBanner variant="warning" message={t('receptionOwner.loadError')} /> : (
                <>
                    <h3 className={TEXT}>{t('receptionOwner.devices')}</h3>
                    {view.devices.length === 0 ? <p className={NOTE}>{t('receptionOwner.noDevices')}</p> : (
                        <ul className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
                            {view.devices.map((device) => (
                                <DeviceRow key={device.id} device={device} branch={view.branches.find(({ id }) => id === device.branch_id)?.name ?? ''} when={when} busy={busy} send={send} ask={setAsking} />
                            ))}
                        </ul>
                    )}
                    <ConnectForm branches={view.branches} busy={busy} send={send} when={when} />

                    <h3 className={TEXT}>{t('receptionOwner.people')}</h3>
                    <p className={NOTE}>{t('receptionOwner.peopleHint')} <Link className="underline" href="/cabinet/profile#desk-pin">{t('receptionOwner.ownPin')}</Link></p>
                    {view.branches.map((branch) => (
                        <div key={branch.id} className={`${CARD} space-y-3 p-4`} data-testid="reception-branch">
                            <h4 className={TEXT}>{branch.name}</h4>
                            {branch.people.length === 0 ? <p className={NOTE}>{t('receptionOwner.nobody')}</p> : (
                                <ul className="divide-y divide-[var(--border-subtle)]">
                                    {branch.people.map((person) => (
                                        <li key={person.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                            <div className="min-w-0">
                                                <p className={TEXT}>{nameOf(person.name)}</p>
                                                <p className={NOTE}>{[person.automatic ? t('receptionOwner.automatic') : null, t(`receptionOwner.pin.${person.pin}`),
                                                    person.last_open_at ? t('receptionOwner.lastOpen').replace('{date}', when(person.last_open_at)) : null].filter(Boolean).join(' · ')}</p>
                                            </div>
                                            <div className="flex flex-wrap gap-2">
                                                {person.pin === 'none' ? null : (
                                                    <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setAsking({
                                                        title: t('receptionOwner.resetTitle'), text: t('receptionOwner.resetText').replace('{name}', () => nameOf(person.name)), confirm: t('receptionOwner.reset'),
                                                        run: () => send(`pin:${person.user_id}`, 'DELETE', `/pins/${person.user_id}`),
                                                    })}>{t('receptionOwner.reset')}</Button>
                                                )}
                                                {person.automatic ? null : (
                                                    <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setAsking({
                                                        title: t('receptionOwner.removeTitle'), text: t('receptionOwner.removeText').replace('{name}', () => nameOf(person.name)), confirm: t('receptionOwner.remove'),
                                                        run: () => send(`person:${person.user_id}`, 'PUT', '/people', { branch_id: branch.id, user_ids: [person.user_id], on: false }),
                                                    })}>{t('receptionOwner.remove')}</Button>
                                                )}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <AddPeople branch={branch} team={view.team} busy={busy} send={send} />
                        </div>
                    ))}
                    {view.without_account > 0 ? <p className={NOTE}>{t('receptionOwner.withoutAccount').replace('{count}', String(view.without_account))}</p> : null}

                    {view.log.length > 0 ? (
                        <details className={CARD}>
                            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[15px] font-medium text-[var(--text-primary)]">{t('administrators.log')}</summary>
                            <ul className="divide-y divide-[var(--border-subtle)]">
                                {view.log.map((item) => (
                                    <li key={`${item.at}:${item.action}:${item.target_name ?? ''}`} className="px-4 py-3">
                                        <p className="text-[15px] text-[var(--text-primary)]">{t(`receptionOwner.log.${item.action}`)}</p>
                                        <p className={NOTE}>{[formatVisitDate(item.at, locale, timeZone), item.device_name, ...new Set([item.actor_name, item.target_name])].filter(Boolean).join(' · ')}</p>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    ) : null}
                </>
            )}
            <ConfirmDialog
                open={asking !== null}
                onClose={() => setAsking(null)}
                onConfirm={async () => { await asking?.run(); setAsking(null); }}
                title={asking?.title ?? ''}
                description={asking?.text}
                confirmLabel={asking?.confirm ?? ''}
                cancelLabel={t('administrators.cancel')}
                confirmVariant="danger"
                isLoading={busy !== null}
            />
        </section>
    );
}

function DeviceRow({ device, branch, when, busy, send, ask }: {
    device: DeskOverview['devices'][number]; branch: string; when: (iso: string) => string; busy: string | null; send: Send; ask: (asking: Asking) => void;
}) {
    const { t } = useLanguage();
    const [name, setName] = useState<string | null>(null);
    const path = `/devices/${device.id}`;
    return (
        <li className="space-y-3 px-4 py-3" data-testid="reception-device">
            <div>
                <p className={TEXT}>{device.name}</p>
                <p className={NOTE}>{branch}</p>
                {device.copied_at ? null : <p className={NOTE}>{t('receptionOwner.seen').replace('{date}', when(device.last_seen_at))} · {t('receptionOwner.expires').replace('{date}', when(device.expires_at))}</p>}
            </div>
            {device.copied_at ? <AlertBanner variant="danger" compact message={t('receptionOwner.copied').replace('{date}', when(device.copied_at))} /> : null}
            {device.blocked && !device.copied_at ? <AlertBanner variant="warning" compact message={t('receptionOwner.blocked')} /> : null}
            {device.copied_at ? null : name !== null ? (
                <div className="flex flex-wrap items-end gap-2">
                    <Input label={t('receptionOwner.deviceName')} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
                    <Button type="button" isLoading={busy === device.id} disabled={busy !== null || !name.trim()} onClick={async () => { if (await send(device.id, 'PATCH', path, { action: 'rename', name: name.trim() })) setName(null); }}>{t('administrators.save')}</Button>
                    <Button type="button" variant="ghost" onClick={() => setName(null)}>{t('administrators.cancel')}</Button>
                </div>
            ) : (
                <div className="flex flex-wrap gap-2">
                    {device.blocked ? <Button type="button" isLoading={busy === device.id} disabled={busy !== null} onClick={() => void send(device.id, 'PATCH', path, { action: 'unblock' })}>{t('receptionOwner.unblock')}</Button> : null}
                    <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setName(device.name)}>{t('receptionOwner.rename')}</Button>
                    <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => ask({
                        title: t('receptionOwner.disconnectTitle'), text: t('receptionOwner.disconnectText').replace('{name}', () => device.name), confirm: t('receptionOwner.disconnect'),
                        run: () => send(device.id, 'PATCH', path, { action: 'disconnect' }),
                    })}>{t('receptionOwner.disconnect')}</Button>
                </div>
            )}
        </li>
    );
}

/** The code from the new laptop, then what it is and where it goes: the owner agrees to a named computer of a named branch. */
function ConnectForm({ branches, busy, send, when }: { branches: DeskOverview['branches']; busy: string | null; send: Send; when: (iso: string) => string }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [code, setCode] = useState('');
    const [branch, setBranch] = useState(branches.length === 1 ? branches[0].id : '');
    const [name, setName] = useState('');
    const [since, setSince] = useState<string | null>(null);
    const [done, setDone] = useState(false);
    // The laptop asks for its key a few seconds after the owner agrees, and only then is it in the list.
    useEffect(() => {
        if (!done) return undefined;
        const timers = [3_000, 6_000, 12_000].map((wait) => setTimeout(() => router.refresh(), wait));
        return () => timers.forEach(clearTimeout);
    }, [done, router]);
    const reset = () => { setOpen(false); setCode(''); setName(''); setSince(null); };
    const chosen = branches.find(({ id }) => id === branch);

    if (!open) {
        return (
            <div className="space-y-2">
                {done ? <AlertBanner variant="success" message={t('receptionOwner.connected')} /> : null}
                <Button type="button" variant="outline" onClick={() => { setDone(false); setOpen(true); }}>{t('receptionOwner.connect')}</Button>
            </div>
        );
    }
    return (
        <div className={`${CARD} max-w-xl space-y-4 p-4`} data-testid="reception-connect-form">
            <h3 className={TEXT}>{t('receptionOwner.connect')}</h3>
            <p className={NOTE}>{t('receptionOwner.connectHow')}</p>
            <Input label={t('receptionOwner.code')} value={code} maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(event) => { setCode(event.target.value); setSince(null); }} />
            <Select label={t('administrator.branch')} value={branch} onChange={(event) => setBranch(event.target.value)}>
                <option value="">{t('receptionOwner.pickBranch')}</option>
                {branches.map(({ id, name: title }) => <option key={id} value={id}>{title}</option>)}
            </Select>
            <Input label={t('receptionOwner.deviceName')} value={name} maxLength={60} placeholder={t('receptionOwner.deviceExample')} onChange={(event) => setName(event.target.value)} />
            {since && chosen ? <AlertBanner variant="info" message={t('receptionOwner.confirm').replace('{date}', when(since)).replace('{branch}', () => chosen.name)} /> : null}
            <div className="flex flex-wrap gap-2">
                {since ? (
                    <Button type="button" isLoading={busy === 'approve'} disabled={busy !== null || !branch || !name.trim()} onClick={async () => {
                        if (await send('approve', 'POST', '/pairing/approve', { code, branch_id: branch, name: name.trim() })) { reset(); setDone(true); }
                    }}>{t('receptionOwner.approve')}</Button>
                ) : (
                    <Button type="button" isLoading={busy === 'preview'} disabled={busy !== null || !code.trim() || !branch || !name.trim()} onClick={async () => {
                        const found = await send<{ created_at: string }>('preview', 'POST', '/pairing/preview', { code });
                        if (found) setSince(found.created_at);
                    }}>{t('receptionOwner.check')}</Button>
                )}
                <Button type="button" variant="ghost" disabled={busy !== null} onClick={reset}>{t('administrators.cancel')}</Button>
            </div>
        </div>
    );
}

function AddPeople({ branch, team, busy, send }: { branch: DeskOverview['branches'][number]; team: DeskOverview['team']; busy: string | null; send: Send }) {
    const { t } = useLanguage();
    const [chosen, setChosen] = useState('');
    const there = new Set(branch.people.map(({ user_id }) => user_id));
    const others = team.filter(({ user_id }) => !there.has(user_id));
    const masters = others.filter(({ branch_id, owner }) => !owner && branch_id === branch.id);
    if (others.length === 0) return null;
    const add = async (ids: string[]) => { if (await send(`add:${branch.id}`, 'PUT', '/people', { branch_id: branch.id, user_ids: ids, on: true })) setChosen(''); };
    return (
        <div className="flex flex-wrap items-end gap-2">
            <Select label={t('receptionOwner.add')} containerClassName="min-w-0 flex-1 sm:max-w-xs" value={chosen} disabled={busy !== null} onChange={(event) => setChosen(event.target.value)}>
                <option value="">{t('receptionOwner.pickPerson')}</option>
                {others.map((person) => <option key={person.user_id} value={person.user_id}>{person.name || t('administrators.noName')}{person.owner ? ` · ${t('receptionOwner.you')}` : ''}</option>)}
            </Select>
            <Button type="button" variant="outline" disabled={busy !== null || !chosen} onClick={() => void add([chosen])}>{t('receptionOwner.addButton')}</Button>
            {masters.length > 1 ? <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void add(masters.map(({ user_id }) => user_id))}>{t('receptionOwner.addAll')}</Button> : null}
        </div>
    );
}
