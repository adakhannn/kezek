'use client';

import { formatStaffName } from '@shared-client/i18n';

import { DeskBar, useNow } from './DeskBar';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { SuccessCheck } from '@/components/ui/SuccessCheck';
import type { VisitPlace } from '@/lib/reception/doorTypes';
import type { DeskReady } from '@/lib/reception/screenTypes';
import { clockTime, fill, ticketHeadline } from '@/lib/walkInQueue/clientQueueModel';

const SOON_MS = 60_000;

/** «Вы в очереди к мастеру Азиз»: the last words to the person at the tablet; from here on their place is on their phone. */
export function PlaceScreen({ place, desk, onDone }: { place: VisitPlace; desk: DeskReady; onDone: () => void }) {
    const { t, locale } = useLanguage();
    const now = useNow();
    const later = place.eta_start && Date.parse(place.eta_start) - now > SOON_MS ? fill(t('reception.visit.about'), { time: clockTime(place.eta_start, desk.time_zone) }) : null;
    return (
        <div data-testid="reception-place">
            <DeskBar title={desk.business_name} note={desk.branch_name} timeZone={desk.time_zone}><></></DeskBar>
            <div role="status" className="mx-auto flex w-full max-w-[42rem] flex-col items-center gap-5 px-4 py-12 text-center">
                <SuccessCheck size={96} />
                <h2 className="text-[32px] font-semibold leading-10 text-[var(--text-primary)]">
                    {place.staff_name ? fill(t('reception.visit.placeWith'), { name: formatStaffName(place.staff_name, locale) }) : t('reception.visit.place')}
                </h2>
                <p className="text-xl text-[var(--text-primary)]">{[ticketHeadline(place, t, locale), later].filter(Boolean).join(', ')}</p>
                <p className="text-[17px] text-[var(--text-secondary)]">{t(place.told_by === 'app' || place.told_by === 'telegram' ? `queue.client.told.${place.told_by}` : 'reception.visit.follow')}</p>
                <Button type="button" size="lg" onClick={onDone} data-testid="reception-place-done">{t('reception.visit.done')}</Button>
            </div>
        </div>
    );
}
