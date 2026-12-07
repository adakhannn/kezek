'use client';

import { audienceVisibleTo, salonSideFor, type ClientAudience } from '@shared-client/audience';
import { publicReviewRating, reviewCountForm } from '@shared-client/reviewRating';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type CSSProperties, useState } from 'react';

import { WalkInQueueBlock } from './queue/WalkInQueueBlock';

import { AudienceSalonHint, AudienceSwitch, useAudienceChoice } from '@/app/_components/AudienceControls';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { RankingBadgeChip } from '@/components/ReviewRating';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { SalonCover } from '@/components/ui/SalonCover';
import { SalonLogo } from '@/components/ui/SalonLogo';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { phoneHref, resolvePublicContacts } from '@/lib/businessContacts';
import { formatStaffName, getServiceName } from '@/lib/i18nHelpers';
import type { PublicBranch, PublicBusinessPageView, PublicBusinessPromotion, PublicService } from '@/lib/publicBusinessPageData';
import { shortAddress } from '@/lib/shortAddress';
import { supabase } from '@/lib/supabaseClient';

type Data = Omit<PublicBusinessPageView, 'promotions'> & { promotions?: PublicBusinessPageView['promotions'] };
type Translate = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

/** One visible service row; the same service in several branches is shown once (client design §4.2). */
type ServiceRow = {
    key: string;
    service: PublicService;
    branchIds: string[];
};

/**
 * The salon page as a storefront (client design §4.2): identity, services (each row starts booking
 * with it), masters, branches with route and call, promotions only when there are any, and one
 * «Записаться» — a sticky bar on phones, a side card on desktop.
 */
export default function BusinessInfo({
    data,
    viewerAudience = null,
    signedIn = false,
}: {
    data: Data;
    /** «Для кого» (docs/AUDIENCE_SPLIT.md): the client's side from the cookie or the profile. */
    viewerAudience?: ClientAudience | null;
    signedIn?: boolean;
}) {
    const { biz, branches, services, staff, promotions = [] } = data;
    const { t, locale } = useLanguage();
    const { audience, choose: chooseAudience, saving: audienceSaving } = useAudienceChoice({ initial: viewerAudience, signedIn });
    // Services for the client's side or for everyone; a salon for the other side shows a hint instead.
    const visibleServices = services.filter((service) => audienceVisibleTo(service.audience, audience));
    const salonSide = salonSideFor(biz.audience, services.map((service) => service.audience), audience);
    const showAudienceSwitch = services.some((service) => service.audience && service.audience !== 'all');
    const queryClient = useQueryClient();
    const hasActiveBranches = branches.length > 0;
    const noBranchesMessage = t('booking.empty.noBranches', 'Здесь пока нельзя записаться онлайн. Загляните позже.');
    const bookingHref = `/b/${biz.slug}/booking`;

    const handlePrefetchBookingData = () => {
        const branchIds = branches.map((branch) => branch.id);
        const staffIds = staff.map((person) => person.id);

        branchIds.forEach((branchId) => {
            queryClient.prefetchQuery({
                queryKey: ['branch-promotions', branchId],
                queryFn: async () => {
                    const { data: promoData, error } = await supabase
                        .from('branch_promotions')
                        .select('id, promotion_type, title_ru, params')
                        .eq('branch_id', branchId)
                        .eq('is_active', true)
                        .order('created_at', { ascending: false });

                    if (error) throw error;
                    return (promoData || []) as Array<{
                        id: string;
                        promotion_type: string;
                        title_ru: string | null;
                        params: Record<string, unknown>;
                    }>;
                },
                staleTime: 2 * 60 * 1000,
            });
        });

        if (staffIds.length > 0) {
            queryClient.prefetchQuery({
                queryKey: ['service-staff', biz.id, staffIds.sort().join(',')],
                queryFn: async () => {
                    const { data: serviceStaffData, error } = await supabase
                        .from('service_staff')
                        .select('service_id, staff_id, is_active')
                        .eq('is_active', true)
                        .in('staff_id', staffIds);

                    if (error) throw error;
                    return (serviceStaffData || []) as Array<{ service_id: string; staff_id: string; is_active: boolean }>;
                },
                staleTime: 5 * 60 * 1000,
            });
        }
    };

    const formatName = (name: string): string => formatStaffName(name, locale);
    const plural = (key: string, count: number, fallback: string): string =>
        t(`${key}.${bookingCountForm(count, locale)}`, fallback).replace('{count}', String(count));

    const rating = publicReviewRating(biz);
    const reviews = t(`ratings.reviews.${reviewCountForm(rating.count, locale)}`, '{count}').replace('{count}', String(rating.count));
    const serviceRows = groupServiceRows(visibleServices, locale);
    // The cover column ships separately («Обложка салона» in the redesign plan); until then there is none.
    const coverUrl = biz.cover_url ?? null;

    return (
        <div className="pb-28 lg:pb-12">
            <div className="mx-auto grid w-full max-w-[70rem] gap-8 px-4 pt-6 sm:px-6 sm:pt-10 lg:grid-cols-[minmax(0,1fr)_20rem] lg:px-8">
                <div className="min-w-0 space-y-8">
                    {coverUrl ? (
                        <SalonCover name={biz.name} coverUrl={coverUrl} logoUrl={biz.logo_url} className="-mx-4 w-[calc(100%+2rem)] sm:mx-0 sm:w-full sm:rounded-[var(--radius-card)]" />
                    ) : null}
                    {/* Identity */}
                    <section className="flex items-start gap-4">
                        <SalonLogo name={biz.name} logoUrl={biz.logo_url} size="xl" />
                        <div className="min-w-0 flex-1 space-y-1">
                            <h1 className="line-clamp-2 break-words text-[1.375rem] font-bold leading-7 tracking-[-0.01em] text-[var(--text-primary)] sm:text-[1.75rem] sm:leading-9">
                                {biz.name}
                            </h1>
                            {rating.kind === 'rated' ? (
                                <p className="kz-tabular text-[15px] text-[var(--text-secondary)]" data-testid="review-rating">
                                    <span aria-hidden="true" className="text-[var(--status-warning)]">★ </span>
                                    <span className="font-semibold text-[var(--text-primary)]">{rating.label}</span>
                                    {' · '}
                                    {reviews}
                                </p>
                            ) : (
                                <p className="text-[15px] text-[var(--text-muted)]">{t('business.page.newSalon', 'Новый салон')}</p>
                            )}
                            {branches.length > 1 ? (
                                <p className="text-[15px] text-[var(--text-secondary)]">
                                    {plural('business.page.branches', branches.length, '{count}')}
                                </p>
                            ) : branches[0]?.address || biz.address ? (
                                <p className="truncate text-[15px] text-[var(--text-secondary)]" title={branches[0]?.address || biz.address}>
                                    {shortAddress(branches[0]?.address || biz.address)}
                                </p>
                            ) : null}
                        </div>
                    </section>

                    {biz.description ? <Description text={biz.description} t={t} /> : null}

                    {!hasActiveBranches ? (
                        <p role="status" className="rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-4 py-3 text-[15px] text-[var(--text-secondary)]">
                            {noBranchesMessage}
                        </p>
                    ) : null}

                    {/* Services */}
                    {services.length > 0 ? (
                        <section aria-labelledby="salon-services" data-testid="services-section" className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h2 id="salon-services" className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                                    {t('business.info.services', 'Услуги')}
                                </h2>
                                {showAudienceSwitch ? (
                                    <AudienceSwitch value={audience} onChange={(value) => void chooseAudience(value)} disabled={audienceSaving} />
                                ) : null}
                            </div>
                            {salonSide ? (
                                <AudienceSalonHint side={salonSide} onSwitch={(value) => void chooseAudience(value)} />
                            ) : (
                                <ul className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                                    {serviceRows.map((row, index) => {
                                        const name = getServiceName(row.service, locale);
                                        const href = !hasActiveBranches
                                            ? null
                                            : row.branchIds.length === 1
                                                ? `${bookingHref}?branch=${encodeURIComponent(row.branchIds[0])}&service=${encodeURIComponent(row.service.id)}`
                                                : bookingHref;
                                        const caption = [
                                            t('business.page.minutes', '{count} мин').replace('{count}', String(row.service.duration_min)),
                                            row.branchIds.length > 1
                                                ? plural('business.page.inBranches', row.branchIds.length, '{count}')
                                                : null,
                                        ].filter(Boolean).join(' · ');
                                        const content = (
                                            <>
                                                <span className="min-w-0 flex-1">
                                                    <span className="line-clamp-2 block text-[15px] font-semibold leading-[22px] text-[var(--text-primary)]">{name}</span>
                                                    <span className="kz-tabular mt-0.5 block text-[13px] leading-[18px] text-[var(--text-secondary)]">{caption}</span>
                                                </span>
                                                <span className="kz-tabular shrink-0 text-right text-[15px] font-semibold text-[var(--text-primary)]">
                                                    {formatServicePrice(row.service, locale, t)}
                                                </span>
                                            </>
                                        );
                                        const rowClass = `flex min-h-14 items-center gap-4 px-4 py-3 ${index > 0 ? 'border-t border-[var(--border-subtle)]' : ''}`;
                                        return (
                                            <li key={row.key}>
                                                {href ? (
                                                    <Link
                                                        href={href}
                                                        onMouseEnter={handlePrefetchBookingData}
                                                        onFocus={handlePrefetchBookingData}
                                                        aria-label={`${t('business.page.bookService', 'Записаться: {service}').replace('{service}', name)}, ${caption}, ${formatServicePrice(row.service, locale, t)}`}
                                                        className={`kz-press ${rowClass} hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]`}
                                                    >
                                                        {content}
                                                    </Link>
                                                ) : (
                                                    <div className={rowClass}>{content}</div>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </section>
                    ) : null}

                    <WalkInQueueBlock
                        bizId={biz.id}
                        slug={biz.slug}
                        timezone={biz.tz}
                        branches={branches}
                        services={visibleServices}
                        staff={staff}
                        signedIn={signedIn}
                    />

                    {/* Masters */}
                    {staff.length > 0 ? (
                        <section aria-labelledby="salon-masters" className="space-y-3">
                            <h2 id="salon-masters" className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                                {t('business.page.masters', 'Мастера')}
                            </h2>
                            <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:thin] sm:mx-0 sm:px-0">
                                {staff.map((person, index) => {
                                    const personName = formatName(person.full_name);
                                    const personRating = publicReviewRating(person);
                                    const inner = (
                                        <>
                                            <PersonAvatar name={personName} avatarUrl={person.avatar_url} size="lg" />
                                            <span className="line-clamp-2 text-center text-sm font-medium leading-5 text-[var(--text-primary)]">{personName}</span>
                                            {personRating.kind === 'rated' ? (
                                                <span className="kz-tabular text-[13px] text-[var(--text-secondary)]">
                                                    <span aria-hidden="true" className="text-[var(--status-warning)]">★ </span>
                                                    {personRating.label}
                                                </span>
                                            ) : null}
                                            <RankingBadgeChip badge={person.badge} />
                                        </>
                                    );
                                    const cardClass = 'flex w-32 shrink-0 snap-start flex-col items-center gap-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-4';
                                    return (
                                        <li key={person.id} className="kz-enter" style={{ '--kz-i': Math.min(index, 5) } as CSSProperties}>
                                            {hasActiveBranches ? (
                                                <Link
                                                    href={`${bookingHref}?branch=${encodeURIComponent(person.branch_id)}&staff=${encodeURIComponent(person.id)}`}
                                                    aria-label={t('business.page.bookMaster', 'Записаться к мастеру {name}').replace('{name}', personName)}
                                                    className={`kz-press ${cardClass} hover:border-[var(--selected-border)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]`}
                                                >
                                                    {inner}
                                                </Link>
                                            ) : (
                                                <div className={cardClass}>{inner}</div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ) : null}

                    {/* Branches */}
                    {branches.length > 0 ? (
                        <section aria-labelledby="salon-branches" className="space-y-3">
                            <h2 id="salon-branches" className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                                {t('business.info.branches', 'Филиалы')}
                            </h2>
                            <ul className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                                {branches.map((branch, index) => (
                                    <BranchRow key={branch.id} branch={branch} biz={biz} divided={index > 0} t={t} formatName={formatName} />
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {/* Promotions, only when there are any */}
                    {promotions.length > 0 ? (
                        <section aria-labelledby="salon-promotions" data-testid="promotions-section" className="space-y-3">
                            <div className="flex items-center justify-between gap-3">
                                <h2 id="salon-promotions" className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                                    {t('business.info.promotions', 'Акции')}
                                </h2>
                                <Link
                                    href={`/b/${biz.slug}/promotions`}
                                    className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                >
                                    {t('business.info.viewAllPromotions', 'Все акции')}
                                </Link>
                            </div>
                            <ul className="space-y-2">
                                {promotions.slice(0, 2).map((promotion) => {
                                    const branch = branches.find((branchItem) => branchItem.id === promotion.branch_id);
                                    return (
                                        <li key={promotion.id} className="flex items-start gap-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
                                            <PromoIcon />
                                            <div className="min-w-0">
                                                <p className="text-[15px] font-semibold leading-[22px] text-[var(--promo-fg)]">{getPromotionDescription(promotion, t)}</p>
                                                {branch ? (
                                                    <p className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">{formatName(branch.name)}</p>
                                                ) : null}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ) : null}
                </div>

                {/* Desktop side card with the one primary action */}
                {hasActiveBranches ? (
                    <aside className="hidden lg:block">
                        <div className="sticky top-24 space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
                            <p className="line-clamp-2 text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">{biz.name}</p>
                            <Link
                                href={bookingHref}
                                onMouseEnter={handlePrefetchBookingData}
                                onFocus={handlePrefetchBookingData}
                                className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}
                            >
                                {t('business.info.bookButton', 'Записаться')}
                            </Link>
                        </div>
                    </aside>
                ) : null}
            </div>

            {/* Phone sticky bar */}
            {hasActiveBranches ? (
                <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--surface-page)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-lg)] lg:hidden">
                    <Link
                        href={bookingHref}
                        onTouchStart={handlePrefetchBookingData}
                        className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}
                    >
                        {t('business.info.bookButton', 'Записаться')}
                    </Link>
                </div>
            ) : null}
        </div>
    );
}

function Description({ text, t }: { text: string; t: Translate }) {
    const [expanded, setExpanded] = useState(false);
    const long = text.length > 180 || text.split('\n').length > 3;
    return (
        <div>
            <p className={`whitespace-pre-line text-[15px] leading-[22px] text-[var(--text-secondary)] ${!expanded && long ? 'line-clamp-3' : ''}`}>{text}</p>
            {long ? (
                <button
                    type="button"
                    onClick={() => setExpanded((value) => !value)}
                    aria-expanded={expanded}
                    className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                    {expanded ? t('business.page.less', 'Свернуть') : t('business.page.more', 'Ещё')}
                </button>
            ) : null}
        </div>
    );
}

const DIRECTORY_ORDER = ['two_gis', 'google_maps', 'yandex_maps'] as const;

/** A link that opens the route: the branch's own map link, else a map search by its address. */
export function branchRouteHref(branch: Pick<PublicBranch, 'address' | 'directory_links'>): string | null {
    for (const key of DIRECTORY_ORDER) {
        const link = branch.directory_links?.[key];
        if (link) return link;
    }
    return branch.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(branch.address)}` : null;
}

function BranchRow({
    branch,
    biz,
    divided,
    t,
    formatName,
}: {
    branch: PublicBranch;
    biz: Data['biz'];
    divided: boolean;
    t: Translate;
    formatName: (name: string) => string;
}) {
    const name = formatName(branch.name);
    const route = branchRouteHref(branch);
    const phone = resolvePublicContacts(biz, branch).phone;
    const iconButton =
        'kz-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--text-primary)] hover:text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
    return (
        <li className={`flex items-center gap-3 px-4 py-3 ${divided ? 'border-t border-[var(--border-subtle)]' : ''}`}>
            <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-[var(--text-primary)]">{name}</p>
                {branch.address ? (
                    <p className="truncate text-[13px] leading-[18px] text-[var(--text-secondary)]" title={branch.address}>
                        {shortAddress(branch.address)}
                    </p>
                ) : null}
            </div>
            {route ? (
                <a href={route} target="_blank" rel="noreferrer noopener" aria-label={t('business.page.routeTo', 'Маршрут: {branch}').replace('{branch}', name)} className={iconButton}>
                    <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 21s-7-6.2-7-11.5A7 7 0 0119 9.5C19 14.8 12 21 12 21z" />
                        <circle cx="12" cy="9.5" r="2.5" strokeWidth={1.5} />
                    </svg>
                </a>
            ) : null}
            {phone ? (
                <a href={phoneHref(phone)} aria-label={t('business.page.callTo', 'Позвонить: {branch}').replace('{branch}', name)} className={iconButton}>
                    <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5 4h3.5l1.6 4.2-2.2 1.4a11 11 0 006.5 6.5l1.4-2.2L20 15.5V19a1 1 0 01-1 1A16 16 0 014 5a1 1 0 011-1z" />
                    </svg>
                </a>
            ) : null}
        </li>
    );
}

function PromoIcon() {
    return (
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-[var(--promo-bg)] text-[var(--promo-fg)]" aria-hidden="true">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 12v8H4v-8M2 7h20v5H2zM12 20V7M12 7H8.5a2.5 2.5 0 110-5C11 2 12 7 12 7zM12 7h3.5a2.5 2.5 0 100-5C13 2 12 7 12 7z" />
            </svg>
        </span>
    );
}

function groupServiceRows(services: PublicService[], locale: Locale): ServiceRow[] {
    const rows = new Map<string, ServiceRow>();
    for (const service of services) {
        const key = [getServiceName(service, locale).trim().toLowerCase(), service.duration_min, service.price_from ?? '', service.price_to ?? ''].join('|');
        const existing = rows.get(key);
        if (existing) {
            if (!existing.branchIds.includes(service.branch_id)) existing.branchIds.push(service.branch_id);
        } else {
            rows.set(key, { key: service.id, service, branchIds: [service.branch_id] });
        }
    }
    return [...rows.values()];
}

export function getPromotionDescription(
    promotion: PublicBusinessPromotion,
    t: (key: string, fallback?: string) => string,
) {
    const params = promotion.params || {};

    if (promotion.promotion_type === 'free_after_n_visits' && params.visit_count) {
        return t('booking.promotions.freeAfterN', 'Каждая {n}-я услуга бесплатно').replace('{n}', String(params.visit_count));
    }

    if (
        (promotion.promotion_type === 'birthday_discount' ||
            promotion.promotion_type === 'first_visit_discount' ||
            promotion.promotion_type === 'referral_discount_50') &&
        params.discount_percent
    ) {
        return t('booking.promotions.discountPercent', 'Скидка {percent}%').replace('{percent}', String(params.discount_percent));
    }

    return promotion.title_ru || t('business.info.promotionFallback', 'Доступно специальное предложение');
}

function formatServicePrice(
    service: PublicService,
    locale: string,
    t: (key: string, fallback?: string) => string,
): string {
    const from = typeof service.price_from === 'number' ? service.price_from : null;
    const to = typeof service.price_to === 'number' ? service.price_to : null;
    const formatter = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU');
    const currency = t('booking.currency', 'сом');

    if (from !== null && to !== null && from !== to) {
        return `${formatter.format(from)}–${formatter.format(to)} ${currency}`;
    }

    const value = from ?? to;
    return value === null
        ? t('business.info.priceOnRequest', 'Цена по запросу')
        : `${formatter.format(value)} ${currency}`;
}
