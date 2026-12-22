'use client';

import { useEffect, useState } from 'react';

import { WalkInQueueAddForm } from './WalkInQueueAddForm';
import type { BranchRow, ServiceRow } from './bookingsViewTypes';
import { useWalkInQueue } from './useWalkInQueue';
import {
    boardHasTickets,
    callTimedOut,
    clockTime,
    entryActions,
    minutesSince,
    serviceName,
    splitEntries,
    type QueueAction,
    type QueueCommandAnswer,
    type QueueEntry,
    type QueueStaff,
} from './walkInQueueModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import { usePollNotice } from '@/app/reception/PollNotice';
import { useLate } from '@/app/reception/useDeskPoll';
import { CancelReasonDialog } from '@/components/dashboard';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { SkeletonText } from '@/components/ui/Skeleton';
import { isDeletedClientName } from '@/lib/clientCard/clientCardTypes';

type Notice = { variant: 'warning' | 'danger' | 'info'; text: string };

/** Re-renders every 30 s so «ждёт 7 мин» and the call timer stay current between polls. */
function useNow(): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(timer);
    }, []);
    return now;
}

/**
 * «Очередь» of /dashboard/bookings (docs/WALK_IN_QUEUE.md §11): a column per master of the branch with the
 * current visit and the waiting tickets, «Позвать следующего», the ticket actions and «Добавить в очередь».
 * The board polls every 15 s while the tab is visible.
 */
export function WalkInQueuePanel({
    branches,
    services,
    timezone,
    desk = false,
    laptop,
}: {
    branches: BranchRow[];
    services: ServiceRow[];
    timezone: string;
    /** The administrator's cabinet: its own routes, no client list and no link to the settings. */
    desk?: boolean;
    /** The shared laptop of the reception: a desk with its own routes and its own way to send. */
    laptop?: typeof fetch;
}) {
    const { t, locale } = useLanguage();
    const [branchId, setBranchId] = useState<string | null>(branches[0]?.id ?? null);
    const queue = useWalkInQueue(branchId, laptop ? '/api/reception/queue' : desk ? '/api/administrator/queue' : '/api/dashboard/queue', laptop);
    const [adding, setAdding] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [removing, setRemoving] = useState<QueueEntry | null>(null);
    const now = useNow();
    const board = queue.board;
    const late = useLate(laptop ? queue.updatedAt : null);
    const old = usePollNotice({ at: queue.updatedAt, late, failure: queue.error ? { ok: false, status: 0, code: null, message: null, details: null } : null }, timezone);
    const waits = Boolean(queue.busy) || queue.unsure;

    function explain(answer: { ok: true; data: QueueCommandAnswer } | { ok: false; message: string | null; unknown?: boolean }) {
        if (!answer.ok) {
            if (answer.unknown && laptop) return setNotice({ variant: 'warning', text: t('reception.unknown.queue') });
            setNotice({ variant: 'danger', text: answer.message ?? t('queue.action.failed', 'Не удалось выполнить действие. Попробуйте ещё раз.') });
            return;
        }
        if (answer.data.conflict) {
            const conflict = answer.data.conflict;
            setNotice({
                variant: 'warning',
                // The one before from the queue is in the chair: «Не пришёл» would be wrong for them.
                text: (conflict.walk_in ? t('queue.conflictQueue') : t('queue.conflict', 'В это время запись {client} ({time}). Отметьте её «Не пришёл», чтобы освободить время, или примите клиента из очереди без переноса.'))
                    .replace('{client}', conflict.client_name || (conflict.walk_in ? t('queue.conflictQueueUnnamed') : t('queue.conflictUnnamed', 'клиента')))
                    .replace('{time}', `${clockTime(conflict.start_at, timezone)}–${clockTime(conflict.end_at, timezone)}`),
            });
            return;
        }
        if (answer.data.released) {
            setNotice({ variant: 'info', text: t('queue.released', 'Визит прошёл во время другой записи, поэтому запись из очереди отменена и её время освободилось. Добавьте услугу в смену мастера вручную.') });
            return;
        }
        setNotice(null);
    }

    async function run(entry: QueueEntry, action: QueueAction) {
        if (action === 'remove') setRemoving(entry);
        else explain(await queue.act(entry.id, action));
    }

    const actionLabel = (action: QueueAction) => ({
        call: t('queue.action.call', 'Позвать'),
        start: t('queue.action.start', 'Начать'),
        done: t('queue.action.done', 'Готово'),
        skip: t('queue.action.skip', 'Не подошёл'),
        remove: t('queue.action.remove', 'Убрать'),
    })[action];

    const statusLabel = (entry: QueueEntry) => entry.status === 'called' ? t('queue.status.called', 'Позвали')
        : entry.status === 'serving' ? t('queue.status.serving', 'У мастера') : t('queue.status.waiting', 'Ждёт');

    function renderEntry(entry: QueueEntry) {
        const timedOut = board ? callTimedOut(entry, board.settings.call_timeout_min, now) : false;
        const who = isDeletedClientName(entry.client_name) ? t('clients.deleted', 'Удалённый клиент') : entry.client_name || t('queue.walkInClient', 'Клиент в зале');
        return (
            <li key={entry.id} className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2" data-testid="walk-in-entry">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                        <p className="type-label text-[var(--text-primary)]">
                            {who}
                            {entry.client_phone || entry.client_phone_masked ? <span className="type-caption ml-2 text-[var(--text-muted)]">{entry.client_phone || entry.client_phone_masked}</span> : null}
                        </p>
                        <p className="type-caption text-[var(--text-secondary)]">
                            {entry.services.map((service) => serviceName(service, locale)).join(', ')}
                        </p>
                        {!desk && (entry.client_id || entry.client_phone) ? (
                            <ClientCardLauncher
                                className="block"
                                clientId={entry.client_id}
                                clientPhone={entry.client_phone}
                                clientName={entry.client_name}
                                booking={entry.booking_id ? { id: entry.booking_id, startAt: entry.start_at } : null}
                            />
                        ) : null}
                        <p className="type-caption text-[var(--text-muted)]">
                            {t('queue.planned', 'По плану {time}').replace('{time}', `${clockTime(entry.start_at, timezone)}–${clockTime(entry.end_at, timezone)}`)}
                            {entry.status === 'waiting' ? <>{' · '}{t('queue.waitedMin', 'ждёт {min} мин').replace('{min}', String(minutesSince(entry.joined_at, now)))}</> : null}
                            {entry.status === 'called' ? <>{' · '}{t('queue.calledAgo', 'Позвали {min} мин назад').replace('{min}', String(minutesSince(entry.called_at, now)))}</> : null}
                        </p>
                    </div>
                    <Badge variant={entry.status === 'serving' ? 'success' : entry.status === 'called' ? (timedOut ? 'warning' : 'accent') : 'neutral'}>
                        {timedOut ? t('queue.notArrived', 'Не подошёл?') : statusLabel(entry)}
                    </Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                    {entryActions(entry.status).map((action) => (
                        <Button
                            key={action}
                            type="button"
                            size="sm"
                            variant={action === 'remove' ? 'ghost' : action === 'skip' && timedOut ? 'danger' : action === 'skip' ? 'outline' : 'secondary'}
                            isLoading={queue.busy === `${entry.id}:${action}`}
                            disabled={waits}
                            onClick={() => void run(entry, action)}
                            aria-label={`${actionLabel(action)}: ${who}`}
                        >
                            {actionLabel(action)}
                        </Button>
                    ))}
                </div>
            </li>
        );
    }

    function renderStaff(member: QueueStaff) {
        const { current, waiting } = splitEntries(member.entries);
        const shift = member.shift === 'open' ? t('queue.shift.open', 'Смена открыта')
            : member.shift === 'closed' ? t('queue.shift.closed', 'Смена закрыта') : t('queue.shift.none', 'Смена не открыта');
        return (
            <Card key={member.staff_id} variant="elevated" padding="md" data-testid="walk-in-staff">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <h3 className="type-section-title text-[var(--text-primary)]">{member.name}</h3>
                        <p className="type-caption text-[var(--text-muted)]">
                            {member.working_today ? shift : t('queue.notWorkingToday', 'Сегодня не работает')}
                            {' · '}
                            {t('queue.waitingCount', 'Ждут: {count}').replace('{count}', String(waiting.length))}
                        </p>
                    </div>
                    <Button
                        type="button"
                        size="sm"
                        disabled={waiting.length === 0 || waits}
                        isLoading={queue.busy === `${member.staff_id}:next`}
                        onClick={async () => explain(await queue.callNext(member.staff_id))}
                    >
                        {t('queue.action.callNext', 'Позвать следующего')}
                    </Button>
                </div>
                {current.length > 0 ? (
                    <section className="mt-3">
                        <h4 className="type-label text-[var(--text-secondary)]">{t('queue.now', 'Сейчас')}</h4>
                        <ul className="mt-1 space-y-2">{current.map(renderEntry)}</ul>
                    </section>
                ) : null}
                <section className="mt-3">
                    <h4 className="type-label text-[var(--text-secondary)]">{t('queue.waiting', 'Ждут')}</h4>
                    {waiting.length === 0 ? (
                        <p className="type-caption mt-1 text-[var(--text-muted)]">{t('queue.empty', 'В очереди никого')}</p>
                    ) : (
                        <ol className="mt-1 space-y-2">{waiting.map(renderEntry)}</ol>
                    )}
                </section>
            </Card>
        );
    }

    const off = board?.settings.mode === 'off';

    return (
        <section className="space-y-4" data-testid="walk-in-queue-panel">
            <div className="flex flex-wrap items-end justify-between gap-3">
                {branches.length > 1 ? (
                    <Select
                        containerClassName="max-w-xs"
                        label={t('queue.branch', 'Филиал')}
                        value={branchId ?? ''}
                        onChange={(event) => { setAdding(false); setNotice(null); setBranchId(event.target.value || null); }}
                    >
                        {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </Select>
                ) : <span />}
                <div className="flex flex-wrap items-center gap-2">
                    {queue.updatedAt ? (
                        <span className="type-caption text-[var(--text-muted)]">
                            {t('queue.updatedAt', 'Обновлено в {time}').replace('{time}', clockTime(new Date(queue.updatedAt).toISOString(), timezone))}
                        </span>
                    ) : null}
                    <Button type="button" size="sm" variant="ghost" isLoading={queue.loading && !board} onClick={() => void queue.reload()}>
                        {t('queue.refresh', 'Обновить')}
                    </Button>
                    {board && !off ? (
                        <Button type="button" size="sm" onClick={() => setAdding((value) => !value)} aria-expanded={adding} data-testid="walk-in-add-open">
                            {t('queue.add.open', 'Добавить в очередь')}
                        </Button>
                    ) : null}
                </div>
            </div>

            <div aria-live="polite">
                {notice ? <AlertBanner variant={notice.variant} message={notice.text} onClose={() => setNotice(null)} /> : null}
            </div>
            {laptop ? old ? <div role="status" data-testid="reception-connection"><AlertBanner variant="warning" message={old} /></div> : null : queue.error ? <AlertBanner variant="danger" message={t('queue.loadError', 'Не удалось загрузить очередь. Проверьте соединение и обновите.')} /> : null}

            {!board && !queue.error ? (
                <Card padding="lg" aria-busy="true">
                    <p className="type-caption text-[var(--text-muted)]">{t('queue.loading', 'Загружаем очередь…')}</p>
                    <SkeletonText lines={3} className="mt-3" />
                </Card>
            ) : null}

            {board && off ? (
                <AlertBanner
                    variant="info"
                    message={boardHasTickets(board) ? t('queue.offWithTickets', 'Очередь выключена: новых мест нет, текущие дорабатывают до конца дня.') : desk ? t('administrator.queueOff') : t('queue.off', 'Живая очередь выключена. Включите её в настройках бизнеса.')}
                    action={desk ? null : <Link className="type-label underline" href="/dashboard/settings">{t('queue.settingsLink', 'Открыть настройки')}</Link>}
                />
            ) : null}

            {board && adding && branchId && !off ? (
                <WalkInQueueAddForm
                    branchId={branchId}
                    services={services}
                    staff={board.staff}
                    timezone={timezone}
                    busy={queue.busy === 'add'}
                    onAdd={queue.add}
                    onClose={() => setAdding(false)}
                    accountLookup={!desk}
                    newRequestId={queue.newRequestId}
                />
            ) : null}

            {board && board.staff.length === 0 ? (
                <EmptyState compact title={t('queue.noStaff', 'Сегодня в этом филиале никто не работает.')} />
            ) : null}
            {board && board.staff.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {board.staff.map(renderStaff)}
                </div>
            ) : null}
            <CancelReasonDialog
                open={removing !== null}
                onClose={() => setRemoving(null)}
                title={t('queue.action.removeConfirm', 'Почему убираете клиента из очереди? Его запись будет отменена.')}
                submitLabel={t('queue.action.remove', 'Убрать')}
                onSubmit={async (reason) => {
                    if (removing) explain(await queue.act(removing.id, 'remove', reason));
                    return true;
                }}
            />
        </section>
    );
}
