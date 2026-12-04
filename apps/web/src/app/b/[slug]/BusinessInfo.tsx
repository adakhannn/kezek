'use client';

import { audienceVisibleTo, salonSideFor, type ClientAudience } from '@shared-client/audience';
import { useQueryClient } from '@tanstack/react-query';
import Image from 'next/image';
import Link from 'next/link';

import { WalkInQueueBlock } from './queue/WalkInQueueBlock';

import { AudienceSalonHint, AudienceSwitch, useAudienceChoice } from '@/app/_components/AudienceControls';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { RankingBadgeChip, ReviewRating } from '@/components/ReviewRating';
import { PublicContactActions } from '@/components/business/PublicContactActions';
import { Badge } from '@/components/ui/Badge';
import { Card, cardStyles } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { resolvePublicContacts } from '@/lib/businessContacts';
import { formatStaffName, getServiceName } from '@/lib/i18nHelpers';
import type { PublicBusinessPageView, PublicBusinessPromotion, PublicService } from '@/lib/publicBusinessPageData';
import { supabase } from '@/lib/supabaseClient';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type Data = Omit<PublicBusinessPageView, 'promotions'> & { promotions?: PublicBusinessPageView['promotions'] };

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
    // `label` is the key's own translation, shown when a plural form is missing.
    const countLabel = (count: number, key: string, label: string): string =>
        t(`${key}.${bookingCountForm(count, locale)}`, label);

    return (
        <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,rgba(99,102,241,0.08),transparent_26%),radial-gradient(circle_at_top_right,rgba(244,114,182,0.07),transparent_24%),linear-gradient(180deg,var(--surface-canvas),color-mix(in_srgb,var(--surface-muted)_72%,var(--surface-canvas)))]">
            <div className="mx-auto flex w-full max-w-[var(--container-xl)] flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
                <section className="overflow-hidden rounded-[32px] border border-[var(--border-subtle)] bg-[radial-gradient(circle_at_top_left,rgba(99,102,241,0.14),transparent_26%),linear-gradient(180deg,color-mix(in_srgb,var(--surface-card)_96%,transparent),color-mix(in_srgb,var(--surface-elevated)_98%,transparent))] p-6 shadow-[var(--shadow-lg)] sm:p-8">
                    <div className="grid gap-6">
                        <div className="space-y-5">
                            {biz.logo_url ? (
                                <Image
                                    unoptimized
                                    width={80}
                                    height={80}
                                    src={displayAvatarUrl(biz.logo_url)}
                                    alt={biz.name}
                                    className="h-20 w-20 rounded-[22px] border border-[var(--border-subtle)] object-cover shadow-[var(--shadow-sm)]"
                                    data-testid="business-logo"
                                />
                            ) : null}
                            <PageHeader
                                eyebrow={
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Badge variant="accent">
                                            {t('business.hero.badge', 'Проверенный бизнес')}
                                        </Badge>
                                        {promotions.length > 0 ? (
                                            <Badge variant="success">
                                                {promotions.length} {t('business.hero.promotions', 'акции')}
                                            </Badge>
                                        ) : null}
                                        <Badge variant={hasActiveBranches ? 'info' : 'neutral'}>
                                            {hasActiveBranches
                                                ? t('business.hero.bookable', 'Онлайн-запись доступна')
                                                : t('booking.step1.noBranches', 'Онлайн-запись пока недоступна.')}
                                        </Badge>
                                    </div>
                                }
                                title={biz.name}
                                description={biz.description ?? undefined}
                                meta={
                                    <div className="flex flex-wrap items-center gap-3">
                                        <ReviewRating review_avg={biz.review_avg} review_count={biz.review_count} className="px-3 py-1" />
                                        {biz.address ? (
                                            <span className="type-caption rounded-full border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-3 py-1.5 text-[var(--text-secondary)]">
                                                {biz.address}
                                            </span>
                                        ) : null}
                                        <PublicContactActions contacts={resolvePublicContacts(biz)} compact />
                                    </div>
                                }
                                actions={hasActiveBranches ? (
                                    <div className="flex flex-col gap-2 sm:items-end">
                                        <Link
                                            href={`/b/${biz.slug}/booking`}
                                            onMouseEnter={handlePrefetchBookingData}
                                            onFocus={handlePrefetchBookingData}
                                            className={buttonStyles({
                                                variant: 'primary',
                                                size: 'lg',
                                                className: 'min-w-[15rem] shadow-[var(--shadow-md)]',
                                            })}
                                        >
                                            {t('business.info.bookButton', 'Записаться')}
                                        </Link>
                                        <Link
                                            href={promotions.length > 0 ? `/b/${biz.slug}/promotions` : `/b/${biz.slug}/booking`}
                                            className={buttonStyles({
                                                variant: 'outline',
                                                size: 'md',
                                                className: 'min-w-[15rem]',
                                            })}
                                        >
                                            {promotions.length > 0
                                                ? t('business.hero.secondaryCta', 'Смотреть акции')
                                                : t('business.hero.secondaryFallback', 'Выбрать филиал')}
                                        </Link>
                                    </div>
                                ) : (
                                    <p role="status" className="type-body max-w-sm text-[var(--text-secondary)]">
                                        {noBranchesMessage}
                                    </p>
                                )}
                            />

                            <div
                                className={`grid gap-3 ${promotions.length > 0 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}
                                data-testid="business-metrics"
                            >
                                <BusinessMetric
                                    value={branches.length}
                                    label={t('business.metrics.branches', 'Филиалы')}
                                />
                                <BusinessMetric
                                    value={salonSide ? services.length : visibleServices.length}
                                    label={t('business.metrics.services', 'Услуги')}
                                />
                                <BusinessMetric
                                    value={staff.length}
                                    label={t('business.metrics.staff', 'Команда')}
                                />
                                {promotions.length > 0 ? (
                                    <BusinessMetric
                                        value={promotions.length}
                                        label={t('business.metrics.promotions', 'Акции')}
                                    />
                                ) : null}
                            </div>
                        </div>
                    </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                    <div className="space-y-6">
                        <WalkInQueueBlock
                            bizId={biz.id}
                            slug={biz.slug}
                            timezone={biz.tz}
                            branches={branches}
                            services={visibleServices}
                            staff={staff}
                            signedIn={signedIn}
                        />
                        {branches.length > 0 ? (
                            <Card variant="elevated" padding="lg">
                                <SectionHeader
                                    title={t('business.info.branches', 'Филиалы')}
                                    action={
                                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)]">
                                            {branches.length} {countLabel(branches.length, 'business.info.branchesCount', t('business.info.branchesCount', 'локаций'))}
                                        </span>
                                    }
                                />
                                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                                    {branches.map((branch) => (
                                        <div
                                            key={branch.id}
                                            className={cardStyles({
                                                variant: 'default',
                                                padding: 'md',
                                                className:
                                                    'rounded-[24px] border-[var(--border-subtle)] bg-[var(--surface-base)] shadow-[var(--shadow-xs)]',
                                            })}
                                        >
                                            <div className="flex items-start justify-between gap-3">
                                                <div>
                                                    <h3 className="type-label text-[var(--text-primary)]">{formatName(branch.name)}</h3>
                                                    {branch.address ? (
                                                        <p className="type-caption mt-2 text-[var(--text-secondary)]">{branch.address}</p>
                                                    ) : null}
                                                </div>
                                                <ReviewRating review_avg={branch.review_avg} review_count={branch.review_count} className="shrink-0" />
                                            </div>
                                            <PublicContactActions contacts={resolvePublicContacts(biz, branch)} compact className="mt-4" />
                                            {branch.directory_links && Object.values(branch.directory_links).some(Boolean) ? (
                                                <div className="mt-4 flex flex-wrap gap-2">
                                                    {([
                                                        ['instagram', 'Instagram'],
                                                        ['two_gis', '2ГИС'],
                                                        ['google_maps', t('business.apply.links.googleMaps', 'Google Карты')],
                                                        ['yandex_maps', t('business.apply.links.yandexMaps', 'Яндекс Карты')],
                                                    ] as const).map(([key, label]) => branch.directory_links?.[key] ? (
                                                        <a key={key} href={branch.directory_links[key] ?? '#'} target="_blank" rel="noreferrer" className="rounded-full border border-[var(--border-subtle)] px-3 py-1 text-xs text-[var(--accent-primary)] hover:bg-[var(--surface-emphasis)]">
                                                            {label}
                                                        </a>
                                                    ) : null)}
                                                </div>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        ) : null}

                        {services.length > 0 ? (
                            <Card variant="elevated" padding="lg" data-testid="services-section">
                                <SectionHeader
                                    title={t('business.info.services', 'Услуги')}
                                    action={
                                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)]">
                                            {visibleServices.length} {countLabel(visibleServices.length, 'business.info.servicesCount', t('business.info.servicesCount', 'услуг'))}
                                        </span>
                                    }
                                />
                                {showAudienceSwitch ? (
                                    <AudienceSwitch
                                        value={audience}
                                        onChange={(value) => void chooseAudience(value)}
                                        disabled={audienceSaving}
                                        className="mt-4 w-full sm:w-auto"
                                    />
                                ) : null}
                                {salonSide ? (
                                    <div className="mt-5">
                                        <AudienceSalonHint side={salonSide} onSwitch={(value) => void chooseAudience(value)} />
                                    </div>
                                ) : (
                                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                                    {visibleServices.slice(0, 8).map((service) => {
                                        const branch = branches.find((branchItem) => branchItem.id === service.branch_id);

                                        return (
                                            <div
                                                key={service.id}
                                                className={cardStyles({
                                                    variant: 'outlined',
                                                    padding: 'md',
                                                    className: 'rounded-[24px] bg-[var(--surface-card)]',
                                                })}
                                            >
                                                <div className="flex items-start justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <h3 className="type-label text-[var(--text-primary)]">
                                                            {getServiceName(service, locale)}
                                                        </h3>
                                                        {branch ? (
                                                            <p className="type-caption mt-1 text-[var(--text-secondary)]">
                                                                {formatName(branch.name)}
                                                            </p>
                                                        ) : null}
                                                    </div>
                                                    <span className="type-caption shrink-0 rounded-full bg-[var(--surface-emphasis)] px-2.5 py-1 text-[var(--text-secondary)]">
                                                        {service.duration_min} {t('booking.duration.min', 'мин')}
                                                    </span>
                                                </div>
                                                <p className="type-body mt-4 font-semibold text-[var(--text-primary)]">
                                                    {formatServicePrice(service, locale, t)}
                                                </p>
                                            </div>
                                        );
                                    })}
                                    {visibleServices.length > 8 ? (
                                        <div
                                            className={cardStyles({
                                                variant: 'outlined',
                                                padding: 'md',
                                                className: 'flex min-h-[7rem] items-center justify-center rounded-[24px] border-dashed text-center text-[var(--text-muted)]',
                                            })}
                                        >
                                            <span className="type-caption">
                                                +{visibleServices.length - 8} {t('business.info.more', 'ещё')}
                                            </span>
                                        </div>
                                    ) : null}
                                </div>
                                )}
                            </Card>
                        ) : null}

                        {staff.length > 0 ? (
                            <Card variant="elevated" padding="lg">
                                <SectionHeader
                                    title={t('business.info.staff', 'Команда')}
                                    action={
                                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)]">
                                            {staff.length} {countLabel(staff.length, 'business.info.staffCount', t('business.info.staffCount', 'специалистов'))}
                                        </span>
                                    }
                                />
                                <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                    {staff.slice(0, 9).map((person) => {
                                        const branch = branches.find((branchItem) => branchItem.id === person.branch_id);

                                        return (
                                            <div
                                                key={person.id}
                                                className={cardStyles({
                                                    variant: 'default',
                                                    padding: 'md',
                                                    className: 'rounded-[24px] border-[var(--border-subtle)] bg-[var(--surface-base)] shadow-[var(--shadow-xs)]',
                                                })}
                                            >
                                                <div className="flex items-center gap-3">
                                                    {person.avatar_url ? (
                                                        <Image
                                                            unoptimized
                                                            width={48}
                                                            height={48}
                                                            src={displayAvatarUrl(person.avatar_url)}
                                                            alt={formatName(person.full_name)}
                                                            className="h-12 w-12 rounded-full object-cover"
                                                        />
                                                    ) : (
                                                        <div className="type-label flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-emphasis)] text-[var(--text-muted)]">
                                                            {formatName(person.full_name).charAt(0).toUpperCase()}
                                                        </div>
                                                    )}
                                                    <div className="min-w-0">
                                                        <div className="type-label truncate text-[var(--text-primary)]">
                                                            {formatName(person.full_name)}
                                                        </div>
                                                        {branch ? (
                                                            <p className="type-caption truncate text-[var(--text-secondary)]">
                                                                {formatName(branch.name)}
                                                            </p>
                                                        ) : null}
                                                    </div>
                                                </div>

                                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                                    <ReviewRating review_avg={person.review_avg} review_count={person.review_count} />
                                                    <RankingBadgeChip badge={person.badge} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                    {staff.length > 9 ? (
                                        <div
                                            className={cardStyles({
                                                variant: 'outlined',
                                                padding: 'md',
                                                className:
                                                    'flex min-h-[9rem] items-center justify-center rounded-[24px] border-dashed text-center text-[var(--text-muted)]',
                                            })}
                                        >
                                            <span className="type-caption">
                                                +{staff.length - 9} {t('business.info.more', 'ещё')}
                                            </span>
                                        </div>
                                    ) : null}
                                </div>
                            </Card>
                        ) : null}

                        {promotions.length > 0 ? (
                            <Card variant="elevated" padding="lg" data-testid="promotions-section">
                                <SectionHeader
                                    title={t('business.info.promotions', 'Акции')}
                                    description={t(
                                        'business.info.promotionsDescription',
                                        'Действующие скидки и специальные предложения',
                                    )}
                                    action={
                                        <Link
                                            href={`/b/${biz.slug}/promotions`}
                                            className={buttonStyles({ variant: 'outline', size: 'sm' })}
                                        >
                                            {t('business.info.viewAllPromotions', 'Все акции')}
                                        </Link>
                                    }
                                />
                                <div className="mt-5 grid gap-3">
                                    {promotions.slice(0, 4).map((promotion) => {
                                        const branch = branches.find((branchItem) => branchItem.id === promotion.branch_id);
                                        const description = getPromotionDescription(promotion, t);

                                        return (
                                            <div
                                                key={promotion.id}
                                                className={cardStyles({
                                                    variant: 'glass',
                                                    padding: 'md',
                                                    className:
                                                        'rounded-[24px] border-[color:color-mix(in_srgb,var(--status-success)_24%,transparent)] bg-[color:color-mix(in_srgb,var(--status-success)_8%,transparent)]',
                                                })}
                                            >
                                                <div className="flex items-start gap-3">
                                                    <div className="mt-1 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--status-success-soft)] text-[var(--status-success)]">
                                                        %
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="type-body font-semibold text-[var(--text-primary)]">{description}</p>
                                                        {branch ? (
                                                            <p className="type-caption mt-2 text-[var(--text-secondary)]">
                                                                {formatName(branch.name)}
                                                            </p>
                                                        ) : null}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </Card>
                        ) : null}
                    </div>

                    <aside className="space-y-4 lg:sticky lg:top-28 lg:self-start">
                        <Card variant="elevated" padding="lg">
                            <SectionHeader
                                title={hasActiveBranches
                                    ? t('business.cta.title', 'Записаться онлайн')
                                    : t('booking.step1.noBranches', 'Онлайн-запись пока недоступна.')}
                                description={hasActiveBranches ? undefined : noBranchesMessage}
                            />
                            <div className="mt-5 flex flex-col gap-2">
                                {hasActiveBranches ? <Link
                                    href={`/b/${biz.slug}/booking`}
                                    onMouseEnter={handlePrefetchBookingData}
                                    onFocus={handlePrefetchBookingData}
                                    className={buttonStyles({
                                        variant: 'primary',
                                        size: 'lg',
                                        fullWidth: true,
                                    })}
                                >
                                    {t('business.info.bookButton', 'Записаться')}
                                </Link> : null}
                                <Link
                                    href="/"
                                    className={buttonStyles({
                                        variant: 'ghost',
                                        size: 'md',
                                        fullWidth: true,
                                    })}
                                >
                                    {t('business.cta.backToCatalog', 'Вернуться в каталог')}
                                </Link>
                            </div>
                        </Card>
                    </aside>
                </section>
            </div>
        </main>
    );
}

function BusinessMetric({ value, label }: { value: number; label: string }) {
    return (
        <div className="rounded-[22px] border border-[var(--border-subtle)] bg-[color:color-mix(in_srgb,var(--surface-card)_88%,transparent)] p-4 shadow-[var(--shadow-xs)]">
            <div className="type-metric text-[var(--text-primary)]">{value}</div>
            <p className="type-caption mt-2 text-[var(--text-muted)]">{label}</p>
        </div>
    );
}

function getPromotionDescription(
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
