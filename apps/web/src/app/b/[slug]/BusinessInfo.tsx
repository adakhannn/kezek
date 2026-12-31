'use client';

import { audienceSwitchUseful, audienceVisibleTo, salonSideFor, sideForMaster, type ClientAudience } from '@shared-client/audience';
import { localDayAndMinutes } from '@shared-client/availability';
import { closedDayText, closureOn } from '@shared-client/branchClosures';
import { publicReviewRating, reviewCountForm } from '@shared-client/reviewRating';
import { openedByLink } from '@shared-client/shareLinks';
import type { VisitLocale } from '@shared-client/visitFormat';
import { useState } from 'react';

import { ClientBookingChat } from './chat/ClientBookingChat';
import { useServiceStaff } from './hooks/useBookingData';
import { useBookingWindowLocations } from './hooks/useBookingWindowLocations';
import { WalkInQueueBlock } from './queue/WalkInQueueBlock';
import { AnchorTabs, scrollToSection, type AnchorTab } from './salon/AnchorTabs';
import { AvailabilityPanel } from './salon/AvailabilityPanel';
import {
    AboutText,
    BranchList,
    BranchSwitch,
    MasterFilterChip,
    MastersRow,
    OpeningWaiting,
    OpeningWords,
    PromotionLine,
    PromotionWaiting,
    SalonIdentity,
    SelectionCard,
} from './salon/SalonParts';
import { formatServicePrice, ServicePicker } from './salon/ServicePicker';
import { WhenPresent, type PlaceToCome } from './salon/WhenPresent';
import {
    canCombine,
    chooseTimeHref,
    defaultBranchId,
    groupServicesBySpecialty,
    listedServices,
    mapServicesToBranch,
    openingState,
    salonStaffAtBranch,
    selectionTotals,
    validSelection,
    type SalonParams,
    type SelectionRules,
} from './salon/salonModel';
import { openingText } from './salon/salonText';
import { useSalonAvailability } from './salon/useSalonAvailability';

import { AudienceSalonHint, AudienceSwitch, useAudienceChoice } from '@/app/_components/AudienceControls';
import { BusinessFavoriteButton } from '@/app/_components/favorites/FavoriteHeart';
import { FavoritesRoot } from '@/app/_components/favorites/FavoritesRoot';
import { addCalendarDays, homeToday, parseHomeDay } from '@/app/_components/home/homeModel';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SalonCover } from '@/components/ui/SalonCover';
import { SummaryBar } from '@/components/ui/SummaryBar';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { formatStaffName, getServiceName } from '@/lib/i18nHelpers';
import { promotionLine } from '@/lib/promotionCondition';
import type { BranchWeekHours } from '@/lib/publicBranchHours';
import type { PublicBusinessPageView, PublicBusinessPromotion } from '@/lib/publicBusinessPageData';
import type { ClosuresByBranch } from '@/lib/scheduling/branchClosuresPublic';

export { branchRouteHref } from './salon/SalonParts';

type Data = Omit<PublicBusinessPageView, 'promotions'> & { promotions?: PublicBusinessPageView['promotions'] };
type Locale = 'ru' | 'ky' | 'en';

const NO_PARAMS: SalonParams = { branch: null, specialty: null, day: null, staff: null, services: [] };

/**
 * The salon page of direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.2): identity with the
 * opening line, the branch switch, the free-time panel, the services as a multi-select grouped by
 * specialty, masters that filter the services, branches, about, and the one action «Выбрать время» in
 * the summary bar (phones) or the side card (desktop). Services are chosen here; the flow starts at
 * «Время» with the branch, the services, the master and the day.
 */
export default function BusinessInfo({
    data,
    viewerAudience = null,
    signedIn = false,
    params = NO_PARAMS,
    branchHours = {},
    closures = {},
    waitsFor = null,
}: {
    data: Data;
    /** «Для кого» (docs/AUDIENCE_SPLIT.md): the client's side from the cookie or the profile. */
    viewerAudience?: ClientAudience | null;
    signedIn?: boolean;
    /** `branch`, `s`, `d`, `staff`, `service` of the link (direction §4.2). */
    params?: SalonParams;
    /** Weekly working hours per branch for the opening line; empty = unknown. */
    branchHours?: Record<string, BranchWeekHours>;
    /** The dates the branches are closed for, from today on. */
    closures?: ClosuresByBranch;
    /**
     * The place is shown as it was last known, and this is the present answer on its way (PlaceAtOnce). What a visitor relies on waits for it: the
     * prices, the promotion, the hours and the closed days.
     */
    waitsFor?: PlaceToCome | null;
}) {
    const { biz, branches, services, staff, promotions = [] } = data;
    const { t, locale: rawLocale } = useLanguage();
    const locale = (rawLocale === 'ky' || rawLocale === 'en' ? rawLocale : 'ru') as Locale;
    const visitLocale = locale as VisitLocale;
    const { audience, choose: chooseAudience, saving: audienceSaving } = useAudienceChoice({ initial: viewerAudience, signedIn });
    const formatName = (name: string): string => formatStaffName(name, locale);
    const hasActiveBranches = branches.length > 0;

    // ---------- the choice ----------
    // The link is looked up in what is known of the place now, not once: a master who has moved is opened where they work. (The links on posters and in
    // profiles are short and do not say where that is.) What the visitor picks comes before it, and whatever they pick holds the branch.
    const byLink = openedByLink(params, { branches, staff });
    const [pickedBranch, setPickedBranch] = useState<string | null>(null);
    const [pickedMaster, setPickedMaster] = useState<string | null>();
    // The first branch by name is not the same in every alphabet, and the open page does not change its branch with the language.
    const [openedIn] = useState(locale);
    // A link with services but no branch opens on the branch of the first of them.
    const fromService = byLink.branch ? null : services.find((service) => service.id === params.services[0])?.branch_id ?? null;
    const branchId = defaultBranchId(branches, branches.some((branch) => branch.id === pickedBranch) ? pickedBranch : byLink.branch ?? fromService, openedIn, services) ?? '';
    const [selected, setSelected] = useState<string[]>(() => params.services);
    const staffFilter = pickedMaster === undefined ? byLink.staff : pickedMaster;
    const [today] = useState(() => homeToday());
    const [panelDay, setPanelDay] = useState(() => parseHomeDay(params.day).day);

    // ---------- who does what (the flow's rules, bookingSelection.ts) ----------
    const links = useServiceStaff(biz.id, staff).data ?? null;
    const windowLocations = useBookingWindowLocations(biz.id, today, addCalendarDays(today, 13));
    const staffAtBranch = branchId ? salonStaffAtBranch(staff, branchId, windowLocations.answer?.locations ?? []) : [];
    const activeStaffFilter = staffFilter && staffAtBranch.some((person) => person.id === staffFilter) ? staffFilter : null;
    const rules: SelectionRules = { links, staffAtBranch, staffId: activeStaffFilter };

    // «Для кого»: services for the client's side or for everyone; a salon for the other side shows a hint. A chosen master
    // with nothing for that side is shown with all they do, and the switch, which changes nothing then, is away.
    const audiences = services.map((service) => service.audience);
    const side = activeStaffFilter
        ? sideForMaster(listedServices(services, branchId, rules).map((service) => service.audience), audience)
        : audience;
    const audienceServices = services.filter((service) => audienceVisibleTo(service.audience, side));
    const salonSide = salonSideFor(biz.audience, audiences, side);
    const showAudienceSwitch = side === audience && audienceSwitchUseful(audiences, audience);
    const listed = listedServices(audienceServices, branchId, rules);
    const listedIds = listed.map((service) => service.id);
    // Nothing to book here (no services at the branch or for the master): that is said once, without «мест нет» above it.
    const nothingToBook = listed.length === 0 && !salonSide;
    const choice = validSelection(selected, listedIds, rules);
    const chosen = choice.map((id) => listed.find((service) => service.id === id)).filter((service) => !!service);
    const groups = groupServicesBySpecialty(listed, params.specialty);

    const toggleService = (serviceId: string) => {
        setPickedBranch(branchId);
        setSelected(choice.includes(serviceId) ? choice.filter((id) => id !== serviceId) : [...choice, serviceId]);
    };
    const changeBranch = (next: string) => {
        if (next === branchId) return;
        setSelected(mapServicesToBranch(choice, services, next));
        setPickedBranch(next);
    };
    const pickMaster = (staffId: string | null) => {
        setPickedBranch(branchId);
        setPickedMaster(staffId);
    };
    const chooseMaster = (staffId: string) => {
        if (staffId === activeStaffFilter) {
            pickMaster(null);
            return;
        }
        pickMaster(staffId);
        scrollToSection('services');
    };

    // ---------- free time ----------
    const availability = useSalonAvailability(hasActiveBranches && branchId ? {
        slug: biz.slug,
        branchId,
        day: panelDay,
        serviceIds: choice,
        staffId: activeStaffFilter,
        audience: side,
    } : null);
    const currentAnswer = !availability.refreshing && availability.value.kind === 'ok' ? availability.value : null;
    const masterName = activeStaffFilter ? formatName(staff.find((person) => person.id === activeStaffFilter)?.full_name ?? '') : null;
    const scope = choice.length
        ? t('business.panel.forServices')
        : masterName ?? t('business.panel.allMasters');

    // ---------- identity ----------
    const rating = publicReviewRating(biz);
    const reviews = t(`ratings.reviews.${reviewCountForm(rating.count, locale)}`, '{count}').replace('{count}', String(rating.count));
    const salonDay = localDayAndMinutes(new Date(), biz.tz ?? 'Asia/Bishkek')?.day ?? today;
    const openingWords = (hours: Record<string, BranchWeekHours>, closed: ClosuresByBranch) => {
        // A branch closed for dates (a holiday, a repair) comes before its usual hours.
        const closedNow = closureOn(closed[branchId], salonDay);
        let opening = closedNow ? null : openingState(hours[branchId], biz.tz ?? 'Asia/Bishkek');
        // The hours table and the masters' schedules can disagree; free time today wins over «выходной».
        if (opening?.kind === 'closedToday' && currentAnswer && currentAnswer.day === today && currentAnswer.branch.freeCount > 0) opening = null;
        const text = closedNow ? closedDayText(closedNow, salonDay, salonDay, visitLocale, t) : opening ? openingText(opening, t) : null;
        return <OpeningWords text={text} onHours={hasActiveBranches ? () => scrollToSection('branches') : undefined} />;
    };
    const opening = waitsFor
        ? <WhenPresent from={waitsFor} bar={<OpeningWaiting />}>{(page) => openingWords(page?.hours ?? {}, page?.closures ?? {})}</WhenPresent>
        : openingWords(branchHours, closures);

    // ---------- promotions of the branch ----------
    const promotionOf = (all: readonly PublicBusinessPromotion[]) => {
        const here = all.filter((promotion) => promotion.branch_id === branchId);
        return here.length ? (
            <PromotionLine
                href={`/b/${encodeURIComponent(biz.slug)}/promotions`}
                text={getPromotionDescription(here[0], t, locale)}
                more={here.length > 1}
                t={t}
            />
        ) : null;
    };
    const promotion = waitsFor
        ? <WhenPresent from={waitsFor} bar={promotionOf(promotions) ? <PromotionWaiting /> : null}>{(page) => promotionOf(page?.data.promotions ?? [])}</WhenPresent>
        : promotionOf(promotions);

    // ---------- the action ----------
    const totals = selectionTotals(chosen);
    const countLabel = choice.length
        ? t(`booking.flow.services.${bookingCountForm(choice.length, locale)}`, '{count}').replace('{count}', String(choice.length))
        : null;
    const priceText = !waitsFor && chosen.length && (totals.from > 0 || totals.to > 0)
        ? formatServicePrice({ price_from: totals.from || null, price_to: totals.to || null }, locale, t)
        : null;
    const names = chosen.map((service) => getServiceName(service, locale)).join(', ');
    // The flow opens on the first day with free time for this choice (the panel already asked S for it).
    const flowDay = currentAnswer ? currentAnswer.branch.nearest?.day ?? null : panelDay;
    const timeHref = choice.length && branchId
        ? chooseTimeHref({ slug: biz.slug, branchId, serviceIds: choice, staffId: activeStaffFilter, day: flowDay })
        : null;

    const tabs: AnchorTab[] = [
        hasActiveBranches && services.length > 0 ? { id: 'services', label: t('business.info.services', 'Услуги') } : null,
        hasActiveBranches && staffAtBranch.length > 0 ? { id: 'masters', label: t('business.page.masters', 'Мастера') } : null,
        hasActiveBranches ? { id: 'branches', label: t('business.info.branches', 'Филиалы') } : null,
        biz.description ? { id: 'about', label: t('business.salon.about') } : null,
    ].filter((tab): tab is AnchorTab => tab !== null);

    const barOpen = Boolean(timeHref);

    return (
        <div className={barOpen ? 'pb-32 min-[900px]:pb-12' : 'pb-12'}>
            <div className="mx-auto grid w-full max-w-[1180px] gap-6 px-4 pt-5 sm:px-6 sm:pt-8 min-[900px]:grid-cols-[minmax(0,1fr)_360px] min-[900px]:gap-10 lg:px-8">
                <div className="min-w-0 space-y-6">
                    <div className="space-y-4">
                        {/* The heart (favorites CONTRACT §5A): hidden while the feature is off. */}
                        <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                                <SalonIdentity biz={biz} reviews={reviews} opening={opening} t={t} />
                            </div>
                            <BusinessFavoriteButton branches={branches} formatName={formatName} />
                        </div>
                        {hasActiveBranches ? (
                            <BranchSwitch branches={branches} value={branchId} onChange={changeBranch} formatName={formatName} t={t} />
                        ) : null}
                    </div>

                    {!hasActiveBranches ? (
                        <p role="status" className="kz-type-body rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-4 py-3 text-[var(--text-secondary)]">
                            {t('booking.empty.noBranches', 'Здесь пока нельзя записаться онлайн. Загляните позже.')}
                        </p>
                    ) : (
                        <div>
                            {nothingToBook ? (services.length > 0 ? null : (
                                <p role="status" className="kz-type-body rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-4 py-3 text-[var(--text-secondary)]">
                                    {t('business.services.empty')}
                                </p>
                            )) : (
                                <AvailabilityPanel
                                    state={availability.value}
                                    refreshing={availability.refreshing}
                                    animate={availability.animate}
                                    day={panelDay}
                                    today={today}
                                    scope={scope}
                                    locale={visitLocale}
                                    t={t}
                                    onRetry={availability.retry}
                                    onShowDay={setPanelDay}
                                />
                            )}
                            {choice.length === 0 && !salonSide && !nothingToBook ? (
                                <p className="kz-type-caption mt-2 text-[var(--text-muted)]" data-testid="panel-pick-hint">{t('business.panel.pickHint')}</p>
                            ) : null}
                            {promotion}
                        </div>
                    )}

                    {/* «Записаться в чате» (AI v3): renders nothing unless the salon turned it on. */}
                    {hasActiveBranches ? <ClientBookingChat slug={biz.slug} signedIn={signedIn} known={data.chat} /> : null}

                    <AnchorTabs tabs={tabs} label={t('business.salon.sections')} />

                    {hasActiveBranches && services.length > 0 ? (
                        <section id="services" aria-labelledby="salon-services-title" data-testid="services-section" className="scroll-mt-32 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h2 id="salon-services-title" className="kz-type-headline text-[var(--text-primary)]">
                                    {t('business.info.services', 'Услуги')}
                                </h2>
                                {showAudienceSwitch ? (
                                    <AudienceSwitch value={audience} onChange={(value) => void chooseAudience(value)} disabled={audienceSaving} />
                                ) : null}
                            </div>
                            {salonSide ? (
                                <AudienceSalonHint side={salonSide} onSwitch={(value) => void chooseAudience(value)} />
                            ) : (
                                <ServicePicker
                                    groups={groups}
                                    selected={choice}
                                    combinable={(id) => canCombine(id, choice, rules)}
                                    onToggle={toggleService}
                                    locale={locale}
                                    t={t}
                                    masterChip={masterName ? (
                                        <MasterFilterChip name={masterName} onClear={() => pickMaster(null)} t={t} />
                                    ) : null}
                                    empty={masterName ? t('business.master.noServices') : t('business.services.empty')}
                                    waitsFor={waitsFor}
                                />
                            )}
                        </section>
                    ) : null}

                    {biz.walk_in ? (
                        <WalkInQueueBlock
                            bizId={biz.id}
                            slug={biz.slug}
                            timezone={biz.tz}
                            branches={branches}
                            services={audienceServices}
                            staff={staff}
                            signedIn={signedIn}
                        />
                    ) : null}

                    {hasActiveBranches && staffAtBranch.length > 0 ? (
                        <section id="masters" aria-labelledby="salon-masters-title" className="scroll-mt-32 space-y-2">
                            <h2 id="salon-masters-title" className="kz-type-headline text-[var(--text-primary)]">
                                {t('business.page.masters', 'Мастера')}
                            </h2>
                            <MastersRow staff={staffAtBranch} selectedId={activeStaffFilter} onSelect={chooseMaster} formatName={formatName} t={t} />
                        </section>
                    ) : null}

                    {hasActiveBranches ? (
                        <section id="branches" aria-labelledby="salon-branches-title" className="scroll-mt-32 space-y-2">
                            <h2 id="salon-branches-title" className="kz-type-headline text-[var(--text-primary)]">
                                {t('business.info.branches', 'Филиалы')}
                            </h2>
                            <BranchList branches={branches} biz={biz} hours={branchHours} closures={closures} waitsFor={waitsFor} today={salonDay} locale={visitLocale} formatName={formatName} t={t} />
                        </section>
                    ) : null}

                    {biz.description ? (
                        <section id="about" aria-labelledby="salon-about-title" className="scroll-mt-32 space-y-2">
                            <h2 id="salon-about-title" className="kz-type-headline text-[var(--text-primary)]">{t('business.salon.about')}</h2>
                            <AboutText text={biz.description} t={t} />
                        </section>
                    ) : null}
                </div>

                {/* Desktop: the cover and the choice in a sticky side column (§3.5). */}
                {hasActiveBranches ? (
                    <aside className="hidden min-[900px]:block">
                        <div className="sticky top-20 space-y-3">
                            <SalonCover coverUrl={biz.cover_url} className="rounded-[var(--radius-card)]" />
                            <SelectionCard count={countLabel} names={names} price={priceText} href={timeHref} t={t} />
                        </div>
                    </aside>
                ) : null}
            </div>

            {/* Phones: the summary bar slides up with the first service and leaves with the last. */}
            <SummaryBar
                open={barOpen}
                regionLabel={t('business.summary.region')}
                title={countLabel && priceText ? `${countLabel} · ${priceText}` : countLabel}
                subtitle={names}
                action={{ label: t('business.summary.chooseTime'), href: timeHref ?? undefined, testId: 'choose-time' }}
                className="min-[900px]:hidden"
            />
            <FavoritesRoot />
        </div>
    );
}

/** The promotion as the salon page shows it (R9): its title with the condition. */
export function getPromotionDescription(
    promotion: PublicBusinessPromotion,
    t: (key: string, fallback?: string) => string,
    locale: Locale = 'ru',
) {
    return promotionLine(promotion, t, locale) ?? '';
}
