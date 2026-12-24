'use client';

import { useState } from 'react';

import { CabinetQueueAddForm } from './CabinetQueueAddForm';
import { WalkInQueueAddForm } from './WalkInQueueAddForm';
import { WalkInQueueColumn } from './WalkInQueueColumn';
import type { BranchRow, ServiceRow, StaffRow } from './bookingsViewTypes';
import { useQueueClock, useQueueCommands } from './useQueueCommands';
import { useWalkInQueue } from './useWalkInQueue';
import { clockTime, type QueueEntry } from './walkInQueueModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { usePollNotice } from '@/app/reception/PollNotice';
import { useLate } from '@/app/reception/useDeskPoll';
import { CancelReasonDialog } from '@/components/dashboard';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { SkeletonText } from '@/components/ui/Skeleton';

/**
 * «Живая очередь» of the desk (docs/WALK_IN_QUEUE.md §11): a card for each master of the branch who takes the queue, and «Добавить в
 * очередь». The board polls every 15 s while the tab is visible.
 */
export function WalkInQueuePanel({
    branches,
    services,
    team,
    performers,
    timezone,
    desk = false,
    laptop,
}: {
    branches: BranchRow[];
    services: ServiceRow[];
    /** The masters of the business: the cabinet reads who performs what. */
    team?: StaffRow[];
    /** The same for a desk, which gets it with the services. A master sent here from another branch may be missing. */
    performers?: Array<{ id: string; service_ids: string[] }>;
    timezone: string;
    /** The administrator's cabinet: its own routes, no client list and no link to the settings. */
    desk?: boolean;
    /** The shared laptop of the reception: a desk with its own routes and its own way to send. */
    laptop?: typeof fetch;
}) {
    const { t } = useLanguage();
    const [branchId, setBranchId] = useState<string | null>(branches[0]?.id ?? null);
    const queue = useWalkInQueue(branchId, laptop ? '/api/reception/queue' : desk ? '/api/administrator/queue' : '/api/dashboard/queue', laptop);
    const [adding, setAdding] = useState(false);
    const commands = useQueueCommands(queue);
    const [removing, setRemoving] = useState<QueueEntry | null>(null);
    const now = useQueueClock();
    const board = queue.board;
    const late = useLate(laptop ? queue.updatedAt : null);
    const old = usePollNotice({ at: queue.updatedAt, late, failure: queue.error ? { ok: false, status: 0, code: null, message: null, details: null } : null }, timezone);
    const waits = Boolean(queue.busy) || queue.unsure;
    const off = board?.settings.mode === 'off';
    // Switched off with people waiting: they are served to the end, nobody new joins.
    const members = (board?.staff ?? []).filter(({ entries }) => !off || entries.length > 0);
    const form = board && adding && branchId && !off ? {
        branchId, services, timezone, staff: board.staff, busy: queue.busy === 'add', onAdd: queue.add, onClose: () => setAdding(false),
        accountLookup: !desk, newRequestId: queue.newRequestId,
    } : null;

    return (
        <section className="space-y-4" data-testid="walk-in-queue-panel">
            <div className="flex flex-wrap items-end justify-between gap-3">
                {branches.length > 1 ? (
                    <Select
                        containerClassName="max-w-xs"
                        label={t('queue.branch', 'Филиал')}
                        value={branchId ?? ''}
                        onChange={(event) => { setAdding(false); commands.clearAll(); setBranchId(event.target.value || null); }}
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
                    message={members.length > 0 ? t('queue.offWithTickets', 'Очередь выключена: новых мест нет, текущие дорабатывают до конца дня.') : desk ? t('administrator.queueOff') : t('queue.off', 'Живая очередь выключена. Включите её в настройках бизнеса.')}
                    action={desk ? null : <Link className="type-label underline" href="/dashboard/settings">{t('queue.settingsLink', 'Открыть настройки')}</Link>}
                />
            ) : null}

            {form && team ? <CabinetQueueAddForm {...form} team={team} /> : null}
            {form && !team ? (
                <WalkInQueueAddForm {...form} performs={(staffId, serviceId) => performers?.find(({ id }) => id === staffId)?.service_ids.includes(serviceId) ?? true} />
            ) : null}

            {board && !off && members.length === 0 ? <EmptyState compact title={t('queue.noStaff')} /> : null}
            {board && members.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {members.map((member) => (
                        <WalkInQueueColumn
                            key={member.staff_id}
                            member={member}
                            timezone={timezone}
                            now={now}
                            callTimeoutMin={board.settings.call_timeout_min}
                            shifts={board.settings.shifts !== false}
                            busy={queue.busy}
                            disabled={waits}
                            attendance="both"
                            canRemove
                            cards={!desk}
                            notice={commands.notices[member.staff_id]}
                            onNoticeClose={() => commands.clear(member.staff_id)}
                            onAction={(entry, action) => { if (action === 'remove') setRemoving(entry); else void commands.act(entry, action); }}
                            onCallNext={(next) => void commands.callNext(member.staff_id, next)}
                            onAttend={(bookingId, attended) => void commands.attend(member.staff_id, bookingId, attended)}
                        />
                    ))}
                </div>
            ) : null}
            <CancelReasonDialog
                open={removing !== null}
                onClose={() => setRemoving(null)}
                title={t('queue.action.removeConfirm')}
                submitLabel={t('queue.action.remove', 'Убрать')}
                keepLabel={t('queue.action.removeKeep')}
                onSubmit={async (reason) => {
                    if (removing) await commands.act(removing, 'remove', reason);
                    return true;
                }}
            />
        </section>
    );
}
