'use client';

import { formatVisitTime } from '@shared-client/visitFormat';

import type { DeskPoll } from './useDeskPoll';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';

type Read = Pick<DeskPoll<unknown>, 'at' | 'failure' | 'late'>;

/** What is wrong with the data on the screen, in words; null while it is fresh. */
export function usePollNotice({ at, failure, late }: Read, timeZone: string): string | null {
    const { t } = useLanguage();
    const of = (key: string) => t(key).replace('{time}', at ? formatVisitTime(new Date(at), timeZone) : '');
    if (failure?.message) return at ? `${failure.message} ${of('reception.dataAt')}` : failure.message;
    if (failure) return at ? of('reception.offlineAt') : t('reception.noConnection');
    return late ? of('reception.lateAt') : null;
}

export function PollNotice({ poll, timeZone, retry }: { poll: Read & { data: unknown }; timeZone: string; retry?: () => void }) {
    const { t } = useLanguage();
    const text = usePollNotice(poll, timeZone);
    if (!text) return null;
    return (
        <div role="status" className="space-y-2" data-testid="reception-connection">
            <AlertBanner variant="warning" message={text} />
            {retry && !poll.data ? <Button type="button" onClick={retry}>{t('reception.retry')}</Button> : null}
        </div>
    );
}
