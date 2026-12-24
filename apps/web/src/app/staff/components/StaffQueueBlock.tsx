'use client';

import { useMemo, useState } from 'react';

import { useStaffFinanceOn } from '../staffSelectionContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { WalkInQueueAddForm } from '@/app/dashboard/bookings/components/WalkInQueueAddForm';
import { WalkInQueueColumn } from '@/app/dashboard/bookings/components/WalkInQueueColumn';
import type { ServiceRow } from '@/app/dashboard/bookings/components/bookingsViewTypes';
import { useQueueClock, useQueueCommands } from '@/app/dashboard/bookings/components/useQueueCommands';
import { useWalkInQueue } from '@/app/dashboard/bookings/components/useWalkInQueue';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { staffSelectionHeaders } from '@/lib/staffSelection';

/** The board of a master has no branch in its address: the card in the header says whose it is. */
const OWN = 'own';

/**
 * «Живая очередь» in the master's cabinet (docs/WALK_IN_QUEUE.md §11), as in the app: who is next, the buttons without «Убрать», and
 * «Добавить в очередь» with the master's own services. A master says «Пришёл» about a booking by time only while «Финансы» are off.
 */
export function StaffQueueBlock({ staffId, bizId, services }: { staffId: string; bizId: string; services: Array<Omit<ServiceRow, 'branch_id'>> }) {
    const { t } = useLanguage();
    const timezone = useBusinessTimeZone();
    const financeOn = useStaffFinanceOn();
    const request = useMemo<typeof fetch>(() => (input, init) =>
        fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), ...staffSelectionHeaders(staffId) } }), [staffId]);
    const queue = useWalkInQueue(OWN, '/api/staff/queue', request);
    const commands = useQueueCommands(queue);
    const now = useQueueClock();
    const [adding, setAdding] = useState(false);
    const own = useMemo(() => services.map((service) => ({ ...service, branch_id: OWN })), [services]);

    const board = queue.board;
    const member = board?.staff[0];
    const on = board ? board.settings.mode !== 'off' && member?.accepts !== false : false;
    if (board && (!member || (!on && member.entries.length === 0))) return null;
    return (
        <section className="space-y-3" data-testid="staff-queue">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="type-section-title text-[var(--text-primary)]">{t('queue.workspace.title')}</h2>
                {on ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => setAdding((value) => !value)} aria-expanded={adding} data-testid="walk-in-add-open">
                        {t('queue.add.open')}
                    </Button>
                ) : null}
            </div>
            {queue.error ? <AlertBanner variant="danger" message={t('queue.loadError')} /> : null}
            {!board && !queue.error ? <p className="type-caption text-[var(--text-muted)]" role="status">{t('queue.loading')}</p> : null}
            {board && on && adding ? (
                <WalkInQueueAddForm
                    own
                    branchId={OWN}
                    services={own}
                    staff={board.staff}
                    timezone={timezone}
                    busy={queue.busy === 'add'}
                    onAdd={queue.add}
                    onClose={() => setAdding(false)}
                    accountLookup={false}
                    newRequestId={queue.newRequestId}
                />
            ) : null}
            {board && member ? (
                <WalkInQueueColumn
                    member={member}
                    timezone={timezone}
                    now={now}
                    callTimeoutMin={board.settings.call_timeout_min}
                    shifts={board.settings.shifts !== false}
                    busy={queue.busy}
                    disabled={Boolean(queue.busy)}
                    attendance={financeOn ? 'none' : 'came'}
                    canRemove={false}
                    cards
                    bizId={bizId}
                    showName={false}
                    notice={commands.notices[member.staff_id]}
                    onNoticeClose={() => commands.clear(member.staff_id)}
                    onAction={(entry, action) => void commands.act(entry, action)}
                    onCallNext={(next) => void commands.callNext(member.staff_id, next)}
                    onAttend={(bookingId, attended) => void commands.attend(member.staff_id, bookingId, attended)}
                />
            ) : null}
        </section>
    );
}
