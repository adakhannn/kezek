'use client';

import { frequentFirst } from '@shared-client/takeClient';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { useStaffFinanceOn } from '../staffSelectionContext';

import { TakeClientForm } from './TakeClientForm';
import { VisitQrButton } from './VisitQrButton';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { WalkInQueueAddForm } from '@/app/dashboard/bookings/components/WalkInQueueAddForm';
import { WalkInQueueColumn } from '@/app/dashboard/bookings/components/WalkInQueueColumn';
import type { ServiceRow } from '@/app/dashboard/bookings/components/bookingsViewTypes';
import { useQueueClock, useQueueCommands } from '@/app/dashboard/bookings/components/useQueueCommands';
import { useWalkInQueue } from '@/app/dashboard/bookings/components/useWalkInQueue';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { staffSelectionHeaders } from '@/lib/staffSelection';

/** The board of a master has no branch in its address: the card in the header says whose it is. */
const OWN = 'own';

/**
 * Who is with the master now (docs/WALK_IN_QUEUE.md §11, §17), as in the app. «Принять клиента» is always here: the live queue may be off.
 * While it is on, or somebody is still in it, also who is next, the buttons without «Убрать», and «Добавить в очередь» with the master's own services. A master says «Пришёл» about a booking by time only while «Финансы» are off.
 */
export function StaffQueueBlock({ staffId, bizId, services, recentServiceIds = [] }: {
    staffId: string; bizId: string; services: Array<Omit<ServiceRow, 'branch_id'>>;
    /** One for every recent visit: the service done most often comes first. */
    recentServiceIds?: ReadonlyArray<string | null>;
}) {
    const { t } = useLanguage();
    const timezone = useBusinessTimeZone();
    const financeOn = useStaffFinanceOn();
    const queryClient = useQueryClient();
    const request = useMemo<typeof fetch>(() => async (input, init) => {
        const response = await fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), ...staffSelectionHeaders(staffId) } });
        // A command may have put a line into the shift: the page «Смена» forgets what it showed.
        if (init?.method === 'POST') void queryClient.invalidateQueries({ queryKey: ['finance'] });
        return response;
    }, [queryClient, staffId]);
    const queue = useWalkInQueue(OWN, '/api/staff/queue', request);
    const commands = useQueueCommands(queue);
    const now = useQueueClock();
    const [form, setForm] = useState<'take' | 'add' | null>(null);
    const [begun, setBegun] = useState<string | null>(null);
    const own = useMemo(() => services.map((service) => ({ ...service, branch_id: OWN })), [services]);

    const board = queue.board;
    const member = board?.staff[0];
    const on = board ? board.settings.mode !== 'off' && member?.accepts !== false : false;
    if (board && !member) return null;
    const inUse = on || (member?.entries.length ?? 0) > 0;
    const shifts = board?.settings.shifts !== false;
    return (
        <section className="space-y-3" data-testid="staff-queue">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="type-section-title text-[var(--text-primary)]">{t(on ? 'queue.workspace.title' : 'queue.take.title')}</h2>
                {on ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => setForm(form === 'add' ? null : 'add')} aria-expanded={form === 'add'} data-testid="walk-in-add-open">
                        {t('queue.add.open')}
                    </Button>
                ) : null}
            </div>
            {queue.error ? <AlertBanner variant="danger" message={t('queue.loadError')} /> : null}
            {!board && !queue.error ? <p className="type-caption text-[var(--text-muted)]" role="status">{t('queue.loading')}</p> : null}
            {form === 'take' && board && member ? (
                <TakeClientForm
                    services={frequentFirst(services, recentServiceIds)}
                    timezone={timezone}
                    busy={queue.busy === 'take'}
                    take={queue.take}
                    newRequestId={queue.newRequestId}
                    onBegun={(answer) => { setForm(null); setBegun(answer.entry.id); commands.took(answer); }}
                    onCallFirst={(entryId, called) => {
                        setForm(null);
                        const first = member.entries.find(({ id }) => id === entryId);
                        if (called && first) void commands.act(first, 'start');
                        else void commands.callNext(member.staff_id, { entryId, finishId: member.entries.find(({ status }) => status === 'serving')?.id ?? null });
                    }}
                    onClose={() => setForm(null)}
                />
            ) : (
                <Card variant="elevated" padding="md" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="type-body text-[var(--text-secondary)]">{t('queue.take.text')}</p>
                    <Button type="button" className="shrink-0" disabled={!member || Boolean(queue.busy)} onClick={() => setForm('take')} data-testid="take-client-open">{t('queue.take.title')}</Button>
                </Card>
            )}
            {financeOn && shifts && member && member.shift === null && member.entries.some(({ status }) => status === 'serving') ? (
                <AlertBanner
                    variant="warning"
                    message={t('queue.take.noShift')}
                    action={<Link href="/staff/finance" className={buttonStyles({ size: 'sm', variant: 'outline' })}>{t('queue.take.openShift')}</Link>}
                />
            ) : null}
            {financeOn && shifts && member?.shift === 'closed' && member.entries.some(({ status }) => status === 'serving')
                ? <AlertBanner variant="warning" message={t('queue.take.shiftClosed')} /> : null}
            {board && on && form === 'add' ? (
                <WalkInQueueAddForm
                    own
                    branchId={OWN}
                    services={own}
                    staff={board.staff}
                    timezone={timezone}
                    busy={queue.busy === 'add'}
                    onAdd={queue.add}
                    onClose={() => setForm(null)}
                    accountLookup={false}
                    newRequestId={queue.newRequestId}
                />
            ) : null}
            {board && member && inUse ? (
                <WalkInQueueColumn
                    queueOn={on}
                    underServing={(entry) => (
                        <>
                            <VisitQrButton key={`${entry.id}:${begun === entry.id}`} entryId={entry.id} openNow={begun === entry.id} request={request} keptBy={entry.client_id ? entry.client_name || t('queue.walkInClient') : null} />
                            {financeOn && member.shift === 'open' ? <p className="type-caption w-full text-[var(--text-muted)]">{t('queue.take.toShift')}</p> : null}
                        </>
                    )}
                    member={member}
                    timezone={timezone}
                    now={now}
                    callTimeoutMin={board.settings.call_timeout_min}
                    shifts={shifts}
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
