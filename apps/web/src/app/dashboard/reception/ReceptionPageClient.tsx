'use client';

import { RECEPTION_DAYS_BACK, type DeskDay, type DeskOverview } from '@shared-client/reception';
import { useState } from 'react';

import { DayView } from './DayView';
import { DeskSettings } from './DeskSettings';
import { useDeskDay } from './useDeskDay';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { shiftDay } from '@/lib/administrator/deskDay';

type First = { branch: string | null; wanted: string | null; day: DeskDay | null };

export function ReceptionPageClient({ bizId, overview, timeZone, today, first }: { bizId: string; overview: DeskOverview; timeZone: string; today: string; first: First }) {
    const { t } = useLanguage();
    // Without a tablet the page begins with how to connect one. It stays so until the page is opened again: the form must not jump away under the owner's finger.
    const [settingsFirst] = useState(overview.devices.length === 0);
    const settings = <DeskSettings key="settings" bizId={bizId} view={overview} timeZone={timeZone} />;
    const day = first.branch ? <BranchDay key="day" branches={overview.branches} today={today} first={{ ...first, branch: first.branch }} /> : null;
    return (
        <main className="mx-auto max-w-5xl space-y-8 px-3 py-4 sm:px-4 sm:py-6 lg:px-8 lg:py-8" data-testid="reception-page">
            <header>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('receptionOwner.title')}</h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{t('receptionDay.subtitle')}</p>
                <Link href="/help/reception" className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-[var(--accent-text)] hover:underline">{t('receptionOwner.guide')}</Link>
            </header>
            {settingsFirst ? [settings, day] : [day, settings]}
        </main>
    );
}

function BranchDay({ branches, today, first }: { branches: DeskOverview['branches']; today: string; first: First & { branch: string } }) {
    const { t } = useLanguage();
    const [branch, setBranch] = useState(first.branch);
    const [wanted, setWanted] = useState(first.wanted);
    const { day, late, failed, retry } = useDeskDay(branch, wanted, first.day);
    // The salon's own today, once it has been told: a page left open over midnight goes on with the new day.
    const last = day?.today ?? today;
    const earliest = shiftDay(last, -RECEPTION_DAYS_BACK);
    const shown = wanted ?? last;
    const go = (nextBranch: string, nextDay: string) => {
        const past = nextDay < last ? nextDay : null;
        setBranch(nextBranch);
        setWanted(past);
        const query = new URLSearchParams({ ...(branches.length > 1 ? { branch: nextBranch } : {}), ...(past ? { day: past } : {}) }).toString();
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    };
    return (
        <section className="space-y-5" aria-label={t('receptionDay.day')} data-testid="reception-day">
            <div className="flex flex-wrap items-end gap-3">
                {branches.length > 1 ? (
                    <Select label={t('administrator.branch')} containerClassName="w-full sm:w-64" value={branch} onChange={(event) => go(event.target.value, shown)}>
                        {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </Select>
                ) : null}
                <div className="flex w-full items-end gap-2 sm:w-auto">
                    <Button type="button" variant="outline" disabled={shown <= earliest} aria-label={t('administrator.prevDay')} onClick={() => go(branch, shiftDay(shown, -1))}>←</Button>
                    <Input
                        type="date" containerClassName="min-w-0 flex-1 sm:min-w-44" label={t('administrator.date')} min={earliest} max={last} value={shown}
                        onChange={(event) => { const { value } = event.target; if (value && value >= earliest && value <= last) go(branch, value); }}
                    />
                    <Button type="button" variant="outline" disabled={shown >= last} aria-label={t('administrator.nextDay')} onClick={() => go(branch, shiftDay(shown, 1))}>→</Button>
                </div>
                {wanted ? <Button type="button" variant="ghost" onClick={() => go(branch, last)}>{t('administrator.today')}</Button> : null}
            </div>
            {day ? <DayView day={day} late={late} /> : failed ? <LoadFailedNotice message={t('receptionDay.failed')} onRetry={retry} /> : (
                <p className="text-sm text-[var(--text-secondary)]" role="status">{t('reception.loading')}</p>
            )}
        </section>
    );
}
