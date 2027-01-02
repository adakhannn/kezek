'use client';

import { formatStaffName } from '@shared-client/i18n';
import { useState } from 'react';

import { CopyButton } from './CopyButton';
import { SharePoster } from './SharePoster';
import { ShareTexts } from './ShareTexts';
import { QrDialog } from './ShowQr';
import { useCopy } from './useCopy';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { StaffPageHead } from '@/app/dashboard/staff/StaffPageHead';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { Select } from '@/components/ui/Select';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { Share, ShareTarget } from '@/lib/shareTargets';

/** The fields of a profile that lead to the booking. A master has no card in 2ГИС. */
const PLACES = ['instagram', 'story', 'whatsapp', 'gis'] as const;

type Cabinet = 'owner' | 'administrator' | 'master';

/**
 * «Как рассказать клиентам» in all three cabinets: whose link it is, the link itself and where to put it, the poster and the ready texts.
 * Everything on the page follows the first choice, so nobody prints the poster of one master with the link of another.
 */
export function ShareKit({ share, cabinet, back, opened, withQr = false }: {
    share: Share; cabinet: Cabinet; /** Where the page was opened from. */ back: string; opened?: string; /** Somebody came for the code itself: it is on the screen at once. */ withQr?: boolean;
}) {
    const { t, locale } = useLanguage();
    const [chosen, setChosen] = useState(opened);
    // Nobody can be booked here yet: the page says so first.
    const [qrOpen, setQrOpen] = useState(withQr && share.bookable);
    const copy = useCopy();
    const target = share.targets.find(({ id }) => id === chosen) ?? share.targets[0];
    const own = cabinet === 'master';
    const shown = (name: string) => formatStaffName(name, locale);
    const of = (kind: ShareTarget['kind']) => share.targets.filter((item) => item.kind === kind);
    const list = (names: string[]) => names.map(shown).join(', ');
    const whose = (label: string, helperText?: string) => share.targets.length > 1 ? (
        <Select label={label} helperText={helperText} value={target.id} onChange={(event) => setChosen(event.target.value)}>
            {of('business').map(({ id }) => <option key={id} value={id}>{t('share.whole')}</option>)}
            {of('branch').length ? (
                <optgroup label={t('dashboard.nav.branches')}>
                    {of('branch').map(({ id, words }) => <option key={id} value={id}>{shown(words.place ?? '')}</option>)}
                </optgroup>
            ) : null}
            {of('hall').map(({ id, branch }) => <option key={id} value={id}>{branch ? t('share.hallOf').replace('{name}', () => shown(branch)) : t('share.hall')}</option>)}
            {of('master').length ? (
                <optgroup label={t('share.masters')}>
                    {of('master').map(({ id, words, branch }) => <option key={id} value={id}>{[words.name, branch].filter((part) => part !== null).map(shown).join(' · ')}</option>)}
                </optgroup>
            ) : null}
        </Select>
    ) : null;

    const send = async () => {
        if (typeof navigator.share !== 'function') return copy.copy(target.url);
        try {
            await navigator.share({ title: target.words.name, text: t('dashboard.bookingLink.shareText').replace('{name}', () => target.words.name), url: target.url });
        } catch (error) {
            // Closed without a choice: nothing to do.
            if (!(error instanceof Error && error.name === 'AbortError')) await copy.copy(target.url);
        }
    };

    return (
        <div className="space-y-6">
            <StaffPageHead back={{ href: back, label: t(cabinet === 'administrator' ? 'administrator.title' : 'dashboard.nav.home') }} title={t('share.title')} note={t(own ? 'share.lead.master' : 'share.lead')} />

            {own && !target ? <AlertBanner variant="warning" message={t(share.overPlan.length ? 'share.overPlan.master' : 'share.waiting.master')} /> : null}
            {!own && !share.bookable ? <AlertBanner variant="warning" message={t('dashboard.bookingLink.notBookable')} /> : null}
            {!own && share.bookable && share.waiting.length ? (
                <AlertBanner
                    message={t('share.waiting').replace('{names}', () => list(share.waiting))}
                    action={cabinet === 'owner' ? <Link href="/dashboard/staff" className={buttonStyles({ size: 'sm', variant: 'outline' })}>{t('dashboard.nav.staff')}</Link> : undefined}
                />
            ) : null}
            {!own && share.overPlan.length ? (
                <AlertBanner
                    message={t('share.overPlan').replace('{names}', () => list(share.overPlan))}
                    action={cabinet === 'owner' ? <Link href="/dashboard/billing" className={buttonStyles({ size: 'sm', variant: 'outline' })}>{t('dashboard.nav.billing')}</Link> : undefined}
                />
            ) : null}

            {target ? (
                <>
                    {whose(t('share.whose'), t(`share.whose.${target.kind}`))}

                    <Card padding="md" className="space-y-4">
                        <SectionHeader title={t('share.link')} />
                        <p className="select-all break-all rounded-[var(--radius-md)] bg-[var(--surface-raised)] px-3 py-2.5 font-medium text-[var(--text-primary)]" data-testid="share-url">{target.url}</p>
                        <div className="flex flex-wrap items-center gap-2">
                            <CopyButton copy={copy} text={target.url} about={t('share.link')} primary />
                            <Button type="button" variant="outline" onClick={() => void send()}>{t('dashboard.bookingLink.share')}</Button>
                            <Button type="button" variant="outline" onClick={() => setQrOpen(true)}>{t('share.qr.show')}</Button>
                            <a href={target.url} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: 'outline' })}>{t('dashboard.bookingLink.open')}</a>
                        </div>
                        {target.kind === 'hall' ? null : <div className="space-y-2">
                            <h3 className="type-label text-[var(--text-primary)]">{t('share.where')}</h3>
                            <ul className="list-disc space-y-1 pl-5 text-[15px] text-[var(--text-secondary)]">
                                {PLACES.filter((place) => place !== 'gis' || target.kind !== 'master').map((place) => <li key={place}>{t(`share.where.${place}`)}</li>)}
                            </ul>
                        </div>}
                    </Card>
                    {target.kind === 'hall' && !share.queue ? (
                        <AlertBanner
                            variant="info"
                            message={t('share.hall.queue')}
                            action={cabinet === 'owner' ? <Link href="/dashboard/settings#queue" className={buttonStyles({ size: 'sm', variant: 'outline' })}>{t('share.hall.settings')}</Link> : undefined}
                        />
                    ) : null}

                    <SharePoster key={target.id} target={target} />
                    {target.kind === 'hall' ? null : <ShareTexts target={target} copy={copy} />}
                    {qrOpen ? <QrDialog target={target} own={own} choice={whose(t('share.qr.whose'))} onClose={() => setQrOpen(false)} /> : null}
                </>
            ) : null}
        </div>
    );
}
