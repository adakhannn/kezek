'use client';

import { isPhoneIncomplete, phoneToSend } from '@shared-client/phoneInput';
import { useMemo, useRef, useState } from 'react';

import type { ServiceRow } from './bookingsViewTypes';
import { foundUserFromLookup, type FoundUser } from './useQuickDeskClient';
import type { QueueAddInput } from './useWalkInQueue';
import { clockTime, serviceName, type QueueEntry, type QueueStaff } from './walkInQueueModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { lookupClients } from '@/app/dashboard/clients/clientCardApi';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import { Select } from '@/components/ui/Select';

type ClientMode = 'none' | 'new' | 'account';

const MAX_SERVICES = 5;

/**
 * «Добавить в очередь» at the reception (docs/WALK_IN_QUEUE.md §11): a master or «Любой мастер», 1-5
 * services of the branch, and the client: «Клиент в зале», a name and phone, or one found by «Из базы»
 * (POST /api/dashboard/clients/lookup, client card step 3). An account goes with the phone/e-mail the lookup returned
 * (a client of the business, or the confirmed contact typed: 20261214090000); a guest goes with its name and phone. A master adds to
 * their own queue: no choice of a master there.
 */
export function WalkInQueueAddForm({
    branchId,
    services,
    staff,
    timezone,
    busy,
    onAdd,
    onClose,
    newRequestId,
    accountLookup = true,
    own = false,
}: {
    branchId: string;
    services: ServiceRow[];
    staff: QueueStaff[];
    timezone: string;
    busy: boolean;
    onAdd: (input: QueueAddInput, requestId: string) => Promise<{ ok: true; data: { entry: QueueEntry } } | { ok: false; message: string | null; unknown?: boolean }>;
    onClose: () => void;
    newRequestId: () => string;
    /** «Из базы»: closed to an administrator, who does not see the client list. */
    accountLookup?: boolean;
    /** The master's own queue. */
    own?: boolean;
}) {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const [staffId, setStaffId] = useState('');
    const [serviceIds, setServiceIds] = useState<string[]>([]);
    const [mode, setMode] = useState<ClientMode>('none');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [query, setQuery] = useState('');
    const [found, setFound] = useState<FoundUser[] | null>(null);
    const [searching, setSearching] = useState(false);
    const [selected, setSelected] = useState<FoundUser | null>(null);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    // A retry of the same form keeps its Idempotency-Key; any change makes a new request.
    const requestId = useRef<string | null>(null);

    const branchServices = useMemo(() => services.filter((service) => service.branch_id === branchId), [services, branchId]);
    const bookable = staff.filter((member) => member.working_today && member.accepts !== false);

    function touched() {
        requestId.current = null;
        setMessage(null);
    }

    function toggleService(id: string) {
        touched();
        setServiceIds((current) => current.includes(id) ? current.filter((value) => value !== id)
            : current.length >= MAX_SERVICES ? current : [...current, id]);
    }

    async function search() {
        const q = query.trim();
        if (!q || !bizId) return;
        setSearching(true);
        setFound(null);
        setSelected(null);
        try {
            const items = await lookupClients({ bizId, q });
            setFound(items.map(foundUserFromLookup).filter((item): item is FoundUser => item !== null));
        } catch {
            setMessage({ variant: 'danger', text: t('queue.add.searchFailed', 'Поиск не удался. Попробуйте ещё раз.') });
        } finally {
            setSearching(false);
        }
    }

    async function submit() {
        if (serviceIds.length === 0) {
            setMessage({ variant: 'danger', text: t('queue.add.needServices', 'Выберите хотя бы одну услугу.') });
            return;
        }
        if (mode === 'account' && !selected) {
            setMessage({ variant: 'danger', text: t('queue.add.needAccount', 'Выберите клиента из найденных.') });
            return;
        }
        if (mode === 'new' && isPhoneIncomplete(phone)) {
            setMessage({ variant: 'danger', text: t('phoneField.invalid') });
            return;
        }
        const client: Partial<QueueAddInput> = mode === 'new'
            ? { client_name: name.trim() || null, client_phone: phoneToSend(phone) || null }
            : mode === 'account' && selected
                ? selected.accountId
                    ? { client_id: selected.accountId, ...(selected.phone ? { client_phone: selected.phone } : selected.email ? { client_email: selected.email } : {}) }
                    : { client_name: selected.full_name?.trim() || null, client_phone: selected.phone }
                : {};
        requestId.current ??= newRequestId();
        const answer = await onAdd({ branch_id: branchId, staff_id: staffId || null, service_ids: serviceIds, ...client }, requestId.current);
        if (!answer.ok) {
            setMessage({ variant: 'danger', text: answer.unknown ? t('reception.unknown.queueAdd') : answer.message ?? t('queue.add.failed', 'Не удалось добавить в очередь. Попробуйте ещё раз.') });
            return;
        }
        const entry = answer.data.entry;
        const staffName = staff.find((member) => member.staff_id === entry.staff_id)?.name ?? '';
        const who = entry.client_name || selected?.full_name || name.trim() || t('queue.walkInClient', 'Клиент в зале');
        setMessage({
            variant: 'success',
            text: t(own ? 'queue.add.doneOwn' : 'queue.add.done')
                .replace('{name}', who).replace('{staff}', staffName).replace('{time}', clockTime(entry.eta_start ?? entry.start_at, timezone)),
        });
        requestId.current = null;
        setServiceIds([]);
        setName('');
        setPhone('');
        setQuery('');
        setFound(null);
        setSelected(null);
    }

    return (
        <Card variant="elevated" padding="lg" data-testid="walk-in-add-form">
            <h3 className="type-section-title text-[var(--text-primary)]">{t('queue.add.title', 'Добавить в очередь')}</h3>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
                {own ? null : (
                    <Select
                        label={t('queue.add.staff', 'Мастер')}
                        value={staffId}
                        onChange={(event) => { touched(); setStaffId(event.target.value); }}
                        data-testid="walk-in-add-staff"
                    >
                        <option value="">{t('queue.add.anyStaff', 'Любой мастер')}</option>
                        {bookable.map((member) => <option key={member.staff_id} value={member.staff_id}>{member.name}</option>)}
                    </Select>
                )}
                <fieldset>
                    <legend className="type-label text-[var(--text-secondary)]">{t('queue.add.services', 'Услуги')}</legend>
                    <p className="type-caption text-[var(--text-muted)]">{t('queue.add.servicesHint', 'Выберите от одной до пяти услуг.')}</p>
                    {branchServices.length === 0 ? (
                        <p className="type-caption mt-2 text-[var(--text-muted)]">{t('queue.add.noServices', 'В этом филиале нет услуг.')}</p>
                    ) : (
                        <div className="mt-2 flex max-h-48 flex-col gap-1 overflow-y-auto">
                            {branchServices.map((service) => (
                                <label key={service.id} className="flex min-h-[44px] items-center gap-2">
                                    <input
                                        type="checkbox"
                                        className="h-4 w-4"
                                        checked={serviceIds.includes(service.id)}
                                        onChange={() => toggleService(service.id)}
                                    />
                                    <span className="type-body">{serviceName(service, locale)} · {t('queue.durationMin', '{min} мин').replace('{min}', String(service.duration_min))}</span>
                                </label>
                            ))}
                        </div>
                    )}
                </fieldset>
            </div>
            <fieldset className="mt-4">
                <legend className="type-label text-[var(--text-secondary)]">{t('queue.add.client', 'Клиент')}</legend>
                <div className="mt-2 flex flex-wrap gap-2" role="radiogroup">
                    {(accountLookup ? ['none', 'new', 'account'] as const : ['none', 'new'] as const).map((value) => (
                        <Button
                            key={value}
                            type="button"
                            size="sm"
                            variant={mode === value ? 'primary' : 'outline'}
                            role="radio"
                            aria-checked={mode === value}
                            onClick={() => { touched(); setMode(value); }}
                        >
                            {value === 'none' ? t('queue.add.client.none')
                                : value === 'new' ? t('queue.add.client.new', 'Имя и телефон') : t('queue.add.client.account', 'Из базы')}
                        </Button>
                    ))}
                </div>
                {mode === 'new' ? (
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <Input label={t('queue.add.name', 'Имя')} value={name} maxLength={100} onChange={(event) => { touched(); setName(event.target.value); }} />
                        <PhoneField label={t('queue.add.phone', 'Телефон')} autoComplete="off" value={phone} onChange={(value) => { touched(); setPhone(value); }} />
                    </div>
                ) : null}
                {mode === 'account' ? (
                    <div className="mt-3 space-y-2">
                        <div className="flex flex-wrap items-end gap-2">
                            <Input
                                containerClassName="flex-1 min-w-[220px]"
                                label={t('queue.add.search', 'Имя, телефон или e-mail клиента')}
                                helperText={t('queue.add.searchHint', 'Клиенты вашего бизнеса по имени, телефону или e-mail; полный номер или e-mail найдёт и аккаунт, который ещё не записывался.')}
                                value={query}
                                maxLength={100}
                                onChange={(event) => { touched(); setQuery(event.target.value); setFound(null); setSelected(null); }}
                                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }}
                            />
                            <Button type="button" variant="secondary" isLoading={searching} onClick={() => void search()}>
                                {t('queue.add.searchButton', 'Найти')}
                            </Button>
                        </div>
                        {found && found.length === 0 ? (
                            <p className="type-caption text-[var(--text-muted)]">{t('queue.add.searchEmpty', 'Никого не нашли. Добавьте клиента по имени и телефону.')}</p>
                        ) : null}
                        {found && found.length > 0 ? (
                            <ul className="space-y-1" role="listbox" aria-label={t('queue.add.client.account', 'Из базы')}>
                                {found.map((user) => (
                                    <li key={user.id}>
                                        <button
                                            type="button"
                                            role="option"
                                            aria-selected={selected?.id === user.id}
                                            onClick={() => { touched(); setSelected(user); }}
                                            className={`min-h-[44px] w-full rounded-[var(--radius-md)] border px-3 py-2 text-left ${selected?.id === user.id ? 'border-[var(--accent-primary)] bg-[var(--surface-emphasis)]' : 'border-[var(--border-subtle)]'}`}
                                        >
                                            <span className="type-label block">
                                                {user.full_name || t('clients.noName', 'Без имени')}
                                                {user.kind === 'guest' ? <span className="type-caption ml-2 text-[var(--text-muted)]">{t('clients.badge.guest', 'Гость')}</span> : null}
                                            </span>
                                            <span className="type-caption block text-[var(--text-muted)]">
                                                {[user.phone || user.email, user.isClient
                                                    ? t('clients.visitsCount', 'Визитов: {count}').replace('{count}', String(user.visits))
                                                    : t('clients.lookup.notClient', 'Аккаунт, ещё не клиент')].filter(Boolean).join(' · ')}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </div>
                ) : null}
            </fieldset>
            <div className="mt-5 flex flex-wrap gap-2">
                <Button type="button" isLoading={busy} onClick={() => void submit()} data-testid="walk-in-add-submit">
                    {t('queue.add.submit', 'Встать в очередь')}
                </Button>
                <Button type="button" variant="ghost" onClick={onClose}>{t('queue.add.cancel', 'Отмена')}</Button>
            </div>
        </Card>
    );
}
