'use client';

import type { CSSProperties, ReactNode } from 'react';

import { WhenPresent, type PlaceToCome } from './WhenPresent';
import type { ServiceGroup } from './salonModel';

import { ServiceToggleRow } from '@/components/ui/ServiceToggleRow';
import { SkeletonWord } from '@/components/ui/Skeleton';
import { getServiceName } from '@/lib/i18nHelpers';
import type { PublicService } from '@/lib/publicBusinessPageData';

type Translate = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

/** «600–900 сом», «500 сом» or «Цена по запросу» (the salon page's price format). */
export function formatServicePrice(service: Pick<PublicService, 'price_from' | 'price_to'>, locale: string, t: Translate): string {
    // 0 in the base is a price that was not filled in.
    const from = service.price_from || null;
    const to = service.price_to || null;
    const formatter = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU');
    const currency = t('booking.currency', 'сом');
    if (from !== null && to !== null && from !== to) return `${formatter.format(from)}–${formatter.format(to)} ${currency}`;
    const value = from ?? to;
    return value === null ? t('business.info.priceOnRequest', 'Цена по запросу') : `${formatter.format(value)} ${currency}`;
}

/**
 * The services of the branch as checkbox rows grouped by specialty (direction §3.5): «+» → ink «✓», a
 * service no master can do together with the choice is dimmed with «Нельзя совместить с выбранным». A
 * group label shows only when there is more than one group.
 */
export function ServicePicker({
    groups,
    selected,
    combinable,
    onToggle,
    locale,
    t,
    masterChip,
    empty,
    waitsFor = null,
}: {
    groups: ReadonlyArray<ServiceGroup<PublicService>>;
    selected: readonly string[];
    combinable: (serviceId: string) => boolean;
    onToggle: (serviceId: string) => void;
    locale: Locale;
    t: Translate;
    /** «Мастер: Гульнара Ташиева ×» over the rows. */
    masterChip?: ReactNode;
    /** Shown instead of the rows when the branch (or the master) has no services. */
    empty: string;
    /** The services are those of last time: their prices come with the present answer. */
    waitsFor?: PlaceToCome | null;
}) {
    const labelled = groups.length > 1;
    // The enter stagger counts rows across groups (first six only).
    const offsets = groups.map((_, groupIndex) => groups.slice(0, groupIndex).reduce((sum, group) => sum + group.services.length, 0));
    const priceOf = (service: PublicService): ReactNode => (waitsFor ? (
        <WhenPresent from={waitsFor} bar={<SkeletonWord className="h-4 w-16" />}>
            {(page) => {
                const present = page?.data.services.find((item) => item.id === service.id);
                return present ? formatServicePrice(present, locale, t) : null;
            }}
        </WhenPresent>
    ) : formatServicePrice(service, locale, t));
    return (
        <div className="space-y-1.5">
            {masterChip}
            {groups.length === 0 ? (
                <p className="kz-type-body rounded-[var(--radius-card)] bg-[var(--surface-card)] px-3 py-3 text-[var(--text-secondary)]" role="status">
                    {empty}
                </p>
            ) : null}
            {groups.map((group, groupIndex) => (
                <div key={group.key} data-testid="service-group" data-specialty={group.key} id={`services-${group.key}`} className="scroll-mt-32">
                    {labelled ? (
                        <h3 className="kz-type-caption pb-1.5 pt-4 text-[var(--text-muted)] first:pt-1">
                            {group.key === 'other' ? t('business.services.other') : t(`home.specialty.${group.key}`)}
                        </h3>
                    ) : null}
                    <ul className="space-y-1.5">
                        {group.services.map((service, serviceIndex) => {
                            const allowed = combinable(service.id);
                            const position = offsets[groupIndex] + serviceIndex;
                            return (
                                <li key={service.id} className="kz-enter" style={{ '--kz-i': Math.min(position, 5) } as CSSProperties}>
                                    <ServiceToggleRow
                                        name={getServiceName(service, locale)}
                                        duration={t('business.page.minutes', '{count} мин').replace('{count}', String(service.duration_min))}
                                        price={priceOf(service)}
                                        selected={selected.includes(service.id)}
                                        disabled={!allowed}
                                        disabledCaption={t('business.services.notCombinable')}
                                        onToggle={() => onToggle(service.id)}
                                    />
                                </li>
                            );
                        })}
                    </ul>
                </div>
            ))}
        </div>
    );
}
