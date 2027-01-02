'use client';

import type { CancelReason } from '@core-domain/booking';
import { callNextOutcome } from '@shared-client/queueBoard';
import { useEffect, useState } from 'react';

import type { ColumnNotice } from './WalkInQueueColumn';
import type { useWalkInQueue } from './useWalkInQueue';
import type { QueueAction, QueueCommandAnswer, QueueEntry } from './walkInQueueModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type Commands = Pick<ReturnType<typeof useWalkInQueue>, 'act' | 'callNext' | 'attend'>;
type Answer<T> = { ok: true; data: T } | { ok: false; message: string | null; unknown?: boolean };

/** Re-renders every 30 s so «ждёт 7 мин» and the call timer stay current between polls. */
export function useQueueClock(): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(timer);
    }, []);
    return now;
}

/** The commands of the masters on the screen, and what each of them led to: said in the card of its master until the next one. */
export function useQueueCommands(queue: Commands) {
    const { t } = useLanguage();
    const [notices, setNotices] = useState<Record<string, ColumnNotice>>({});
    const say = (staffId: string, notice: ColumnNotice) => setNotices((all) => ({ ...all, [staffId]: notice }));
    const problem = (answer: { message: string | null; unknown?: boolean }): ColumnNotice['problem'] => answer.unknown
        ? { variant: 'warning', text: t('reception.unknown.queue') } : { variant: 'danger', text: answer.message ?? t('queue.action.failed') };

    async function told(staffId: string, command: Promise<Answer<QueueCommandAnswer>>) {
        const answer = await command;
        say(staffId, answer.ok ? { conflict: answer.data.conflict, overHours: answer.data.over_hours === true } : { problem: problem(answer) });
        return answer;
    }

    return {
        notices,
        clear: (staffId: string) => say(staffId, {}),
        clearAll: () => setNotices({}),
        act: (entry: QueueEntry, action: QueueAction, reason?: CancelReason) => told(entry.staff_id, queue.act(entry.id, action, reason)),
        /** «Принять клиента» has begun a visit: what it goes over is said as after «Начать». */
        took: (answer: QueueCommandAnswer) => say(answer.entry.staff_id, { conflict: answer.conflict ?? null, overHours: answer.over_hours === true }),
        /** The board shows who was called; when nobody was, it is said. */
        callNext: async (staffId: string, next: { entryId: string; finishId: string | null }) => {
            const answer = await told(staffId, queue.callNext(staffId, next));
            const outcome = answer.ok ? callNextOutcome(answer.data, next.finishId !== null) : null;
            if (outcome === 'finished' || outcome === 'behind') say(staffId, { problem: { variant: 'warning', text: t(outcome === 'finished' ? 'queue.nextGone' : 'queue.behind') } });
        },
        /** Refused, the question about the booking stays. */
        attend: async (staffId: string, bookingId: string, attended: boolean) => {
            const answer = await queue.attend(bookingId, attended);
            setNotices((all) => ({ ...all, [staffId]: answer.ok ? {} : { ...all[staffId], problem: problem(answer) } }));
        },
    };
}
