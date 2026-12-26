'use client';

import { getServiceName } from '@shared-client/i18n';
import { useEffect, useRef, useState } from 'react';

import { StaffAccess } from './StaffAccess';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { weekInWords } from '@/components/scheduling/scheduleDays';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { TickList } from '@/components/ui/TickList';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { CardBranch, NewCardSetup } from '@/lib/newCardSetup';

/**
 * What a new master gets together with the name, so that clients can book them at once: the branch, every service of it and its
 * hours. All of it is on from the start, and the owner clears what does not fit.
 */
export function useNewCardSetup(branches: CardBranch[]) {
    const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
    const [notDoing, setNotDoing] = useState<ReadonlySet<string>>(new Set());
    const [ownHours, setOwnHours] = useState(false);
    const branch = branches.find(({ id }) => id === branchId) ?? null;
    const serviceIds = (branch?.services ?? []).map(({ id }) => id).filter((id) => !notDoing.has(id));
    return {
        branch,
        serviceIds,
        ownHours,
        setBranchId,
        setOwnHours,
        tick: (ids: string[], on: boolean) => setNotDoing((current) => new Set(on ? [...current].filter((id) => !ids.includes(id)) : [...current, ...ids])),
        /** The same fields of POST /api/staff/create and /api/staff/create-from-user. */
        request: { branch_id: branchId, service_ids: serviceIds, ...(branch?.week && !ownHours ? { schedule: 'branch' as const } : {}) },
    };
}

type Setup = ReturnType<typeof useNewCardSetup>;

export function NewCardSetupFields({ branches, setup, disabled }: { branches: CardBranch[]; setup: Setup; disabled: boolean }) {
    const { t, locale } = useLanguage();
    const { branch } = setup;
    return (
        <>
            {branches.length > 1 ? (
                <Select label={t('staff.new.branch.label', 'Филиал')} value={branch?.id ?? ''} disabled={disabled} onChange={(event) => setup.setBranchId(event.target.value)} name="branch_id">
                    {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </Select>
            ) : null}
            {branch && branch.services.length > 0 ? (
                <TickList
                    label={t('staff.new.services')}
                    hint={t('staff.new.servicesHint')}
                    items={branch.services.map((service) => ({
                        id: service.id,
                        title: getServiceName(service, locale),
                        note: service.active ? null : t('services.status.hidden'),
                    }))}
                    ticked={new Set(setup.serviceIds)}
                    change={setup.tick}
                    disabled={disabled}
                />
            ) : null}
            {branch?.week ? (
                <label className="flex min-h-11 cursor-pointer items-start gap-3">
                    <input
                        type="checkbox"
                        checked={!setup.ownHours}
                        disabled={disabled}
                        onChange={(event) => setup.setOwnHours(!event.target.checked)}
                        className="mt-0.5 h-5 w-5 shrink-0 rounded border-[var(--border-default)]"
                    />
                    <span className="text-sm text-[var(--text-primary)]">
                        {t('staff.new.schedule')}
                        <span className="type-caption block text-[var(--text-secondary)]">{weekInWords(branch.week, locale, t('scheduling.off').toLowerCase()).join(', ')}</span>
                        <span className="type-caption block text-[var(--text-muted)]">{t('staff.new.scheduleHint')}</span>
                    </span>
                </label>
            ) : null}
        </>
    );
}

/** A card just added in one of the three ways; `setup` is null when nothing new was set on it, `master` is whom a card without an account can invite. */
export type NewCard = { id: string; title: string; text?: string; setup: NewCardSetup | null; master?: { name: string; phone: string | null } };

/** Takes the place of the forms: what was saved with the card and what is left to do on it. */
export function NewCardResult({ card, more, bizName }: { card: NewCard; more: (() => void) | null; bizName: string | null }) {
    const { t } = useLanguage();
    const place = useRef<HTMLDivElement>(null);
    // The button pressed was far down the form.
    useEffect(() => {
        place.current?.focus({ preventScroll: true });
        place.current?.scrollIntoView?.({ block: 'center' });
    }, []);
    const { setup } = card;
    const lost = setup !== null && (setup.services_linked === null || setup.schedule_error === 'failed');
    const facts = setup === null ? [] : [
        setup.services_linked === null
            ? t('staff.new.done.servicesLost')
            : setup.services_linked > 0 ? t('staff.new.done.services').replace('{count}', String(setup.services_linked)) : t('staff.new.done.noServices'),
        setup.schedule_error === 'failed'
            ? t('staff.new.done.scheduleLost')
            : t(setup.schedule_initialized ? 'staff.new.done.schedule' : 'staff.new.done.noSchedule'),
    ];
    return (
        <div ref={place} tabIndex={-1} className="space-y-4 outline-none" data-testid="staff-new-result">
            <AlertBanner variant={lost ? 'warning' : 'success'} title={card.title} message={[card.text, ...facts].filter(Boolean).join(' ')} />
            <div className="flex flex-wrap gap-3">
                {more ? <Button type="button" onClick={more}>{t('staff.new.done.more')}</Button> : null}
                <Link href={`/dashboard/staff/${card.id}`} className={buttonStyles({ variant: 'outline' })}>{t('staff.new.done.open')}</Link>
            </div>
            {card.master ? (
                <section className="space-y-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
                    <h2 className="type-section-title text-[var(--text-primary)]">{t('staff.access.title')}</h2>
                    <StaffAccess staff={{ id: card.id, ...card.master }} bizName={bizName} />
                </section>
            ) : null}
        </div>
    );
}
