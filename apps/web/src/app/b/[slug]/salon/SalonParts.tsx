'use client';

import { closureSentences, type ClosurePeriod } from '@shared-client/branchClosures';
import { closuresAheadNotices, weekHoursLines, type WeekHours } from '@shared-client/branchHours';
import { publicReviewRating } from '@shared-client/reviewRating';
import { sameText } from '@shared-client/sameText';
import type { VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';
import { type CSSProperties, type ReactNode, useState } from 'react';

import { WhenPresent, type PlaceToCome } from './WhenPresent';

import { RankingBadgeChip } from '@/components/ReviewRating';
import { Dialog } from '@/components/ui/Dialog';
import Link from '@/components/ui/IntentLink';
import { LinkPendingIndicator } from '@/components/ui/LinkPendingIndicator';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { SalonThumb } from '@/components/ui/SalonThumb';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { SkeletonWord } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { phoneHref, resolvePublicContacts } from '@/lib/businessContacts';
import type { PublicBranch, PublicBusiness, PublicStaff } from '@/lib/publicBusinessPageData';
import { shortAddress } from '@/lib/shortAddress';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type Translate = (key: string, fallback?: string) => string;

// ---------- identity (§5.2 item 2) ----------

/**
 * 72 thumb (cover crop → logo → monogram), the name in `title`, and one meta line: «★ 4,8 · 37 отзывов»
 * or «Новый салон» · the opening line. A thumb showing the cover opens the photo.
 */
export function SalonIdentity({
    biz,
    reviews,
    opening,
    t,
}: {
    biz: PublicBusiness;
    /** «37 отзывов» in the right plural form. */
    reviews: string;
    /** The opening words (OpeningWords), or a bar while they are being asked for. */
    opening: ReactNode;
    t: Translate;
}) {
    const [photoOpen, setPhotoOpen] = useState(false);
    const rating = publicReviewRating(biz);
    const thumb = <SalonThumb name={biz.name} coverUrl={biz.cover_url} logoUrl={biz.logo_url} size={72} eager />;
    return (
        <section className="flex items-center gap-4" data-testid="salon-identity">
            {biz.cover_url ? (
                <button
                    type="button"
                    onClick={() => setPhotoOpen(true)}
                    aria-label={t('business.salon.photo')}
                    className="kz-press kz-press-sm shrink-0 rounded-[var(--radius-card)]"
                    data-testid="salon-photo-button"
                >
                    {thumb}
                </button>
            ) : (
                thumb
            )}
            <div className="min-w-0 flex-1">
                <h1 className="kz-type-title line-clamp-2 break-words text-[var(--text-primary)]">{biz.name}</h1>
                <p className="kz-type-caption mt-1 text-[var(--text-secondary)]">
                    {rating.kind === 'rated' ? (
                        <span className="kz-tabular" data-testid="review-rating">
                            <span className="font-medium text-[var(--text-primary)]">★ {rating.label}</span>
                            {' · '}
                            {reviews}
                        </span>
                    ) : (
                        <span>{t('business.page.newSalon', 'Новое')}</span>
                    )}
                    {opening}
                </p>
            </div>
            {biz.cover_url ? (
                <Dialog open={photoOpen} onClose={() => setPhotoOpen(false)} title={t('business.salon.photo')} size="lg">
                    {/* eslint-disable-next-line @next/next/no-img-element -- salon pictures come from public storage through the proxy */}
                    <img
                        src={displayAvatarUrl(biz.cover_url)}
                        alt={biz.name}
                        className="max-h-[70dvh] w-full rounded-[var(--radius-card)] object-contain"
                    />
                </Dialog>
            ) : null}
        </section>
    );
}

/** «· Открыто до 20:00» after the rating; nothing when the hours are unknown. */
export function OpeningWords({ text, onHours }: {
    text: string | null;
    /** To the hours of the whole week in «Филиалы»; without it the words are plain text. */
    onHours?: () => void;
}) {
    if (!text) return null;
    return (
        <>
            <span aria-hidden="true"> · </span>
            {onHours ? (
                <button
                    type="button"
                    onClick={onHours}
                    className="kz-tabular relative text-left underline decoration-dotted underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-[13px] before:content-[''] hover:text-[var(--text-primary)]"
                    data-testid="salon-opening"
                    suppressHydrationWarning
                >
                    {text}
                </button>
            ) : (
                <span className="kz-tabular" data-testid="salon-opening" suppressHydrationWarning>
                    {text}
                </span>
            )}
        </>
    );
}

export const OpeningWaiting = () => <><span aria-hidden="true"> · </span><SkeletonWord className="h-3 w-28" /></>;

// ---------- branch switch (§5.2 item 3) ----------

/** Branch names as a segmented control (2–3) or a chip row (4+), the short address under it. */
export function BranchSwitch({
    branches,
    value,
    onChange,
    formatName,
    t,
}: {
    branches: readonly PublicBranch[];
    value: string;
    onChange: (branchId: string) => void;
    formatName: (name: string) => string;
    t: Translate;
}) {
    if (branches.length < 2) return null;
    const selected = branches.find((branch) => branch.id === value);
    const label = t('business.salon.branch');
    return (
        <div data-testid="branch-switch">
            {branches.length <= 3 ? (
                <SegmentedControl<string>
                    fullWidth
                    ariaLabel={label}
                    value={value}
                    onChange={onChange}
                    options={branches.map((branch) => ({ value: branch.id, label: formatName(branch.name) }))}
                />
            ) : (
                <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
                    {branches.map((branch) => {
                        const on = branch.id === value;
                        return (
                            <button
                                key={branch.id}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                onClick={() => onChange(branch.id)}
                                className={clsx(
                                    'kz-press kz-press-sm kz-select kz-type-callout relative inline-flex h-9 items-center rounded-[var(--radius-chip)] px-3',
                                    "before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
                                    on
                                        ? 'bg-[var(--ink-fill)] text-[var(--on-selected)]'
                                        : 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-default)] hover:bg-[var(--surface-raised)]',
                                )}
                            >
                                {formatName(branch.name)}
                            </button>
                        );
                    })}
                </div>
            )}
            {selected?.address ? (
                <p className="kz-type-caption mt-2 truncate text-[var(--text-secondary)]" title={selected.address} data-testid="branch-switch-address">
                    {shortAddress(selected.address)}
                </p>
            ) : null}
        </div>
    );
}

// ---------- promotion line (§5.2 item 5) ----------

export function PromotionLine({ href, text, more, t }: { href: string; text: string; more: boolean; t: Translate }) {
    return (
        <Link
            href={href}
            className="kz-press -mx-2 mt-2 flex min-h-11 items-center gap-2.5 rounded-[var(--radius-card)] px-2 py-1 hover:bg-[var(--surface-raised)]"
            data-testid="promotions-section"
        >
            <PromoTag />
            <span className="kz-type-callout min-w-0 flex-1 text-[var(--promo-fg)]">{text}</span>
            {more ? (
                <span className="kz-type-callout shrink-0 font-semibold text-[var(--accent-text)]">{t('business.info.viewAllPromotions', 'Все акции')}</span>
            ) : null}
        </Link>
    );
}

/** As high as the line itself: what hangs below it stays where it is. */
export const PromotionWaiting = () => <div className="mt-2 flex min-h-11 items-center py-1" aria-hidden="true"><SkeletonWord className="h-4 w-48" /></div>;

function PromoTag() {
    return (
        <svg className="h-5 w-5 shrink-0 text-[var(--promo-fg)]" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1a1 1 0 0 1 .7.3l7.4 7.4a1 1 0 0 1 0 1.4l-8.1 8.1a1 1 0 0 1-1.4 0l-7.4-7.4a1 1 0 0 1-.3-.7z" />
            <circle cx="8.25" cy="8.25" r="1.5" />
        </svg>
    );
}

// ---------- masters (§5.2 item 8) ----------

/** Cards 150 wide: avatar 40, name (2 lines), rating or nothing. A tap filters the services to that master. */
export function MastersRow({
    staff,
    selectedId,
    onSelect,
    formatName,
    t,
}: {
    staff: readonly PublicStaff[];
    selectedId: string | null;
    onSelect: (staffId: string) => void;
    formatName: (name: string) => string;
    t: Translate;
}) {
    return (
        <ul className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:thin] sm:mx-0 sm:scroll-px-0 sm:px-0" data-testid="masters-row">
            {staff.map((person, index) => {
                const name = formatName(person.full_name);
                const rating = publicReviewRating(person);
                const on = person.id === selectedId;
                return (
                    <li key={person.id} className="kz-enter shrink-0 snap-start" style={{ '--kz-i': Math.min(index, 5) } as CSSProperties}>
                        <button
                            type="button"
                            onClick={() => onSelect(person.id)}
                            aria-pressed={on}
                            aria-label={t('business.master.show').replace('{name}', name)}
                            className={clsx(
                                'kz-press kz-select flex h-full w-[150px] flex-col items-start gap-2 rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3 text-left',
                                on ? 'shadow-[inset_0_0_0_1.5px_var(--ink-fill)]' : 'hover:shadow-[inset_0_0_0_1px_var(--border-default)]',
                            )}
                            data-testid="master-filter-card"
                        >
                            <PersonAvatar name={name} avatarUrl={person.avatar_url} size="md" />
                            <span className="kz-type-body-strong line-clamp-2 break-words text-[var(--text-primary)]">{name}</span>
                            {rating.kind === 'rated' ? (
                                <span className="kz-type-caption kz-tabular font-medium text-[var(--text-primary)]">★ {rating.label}</span>
                            ) : null}
                            <RankingBadgeChip badge={person.badge} />
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

/** «Мастер: Гульнара Ташиева ×» over the services. */
export function MasterFilterChip({ name, onClear, t }: { name: string; onClear: () => void; t: Translate }) {
    return (
        <div className="pb-1.5" data-testid="master-filter-chip">
            <span className="kz-type-caption inline-flex h-9 max-w-full items-center gap-1 rounded-[var(--radius-chip)] bg-[var(--ink-fill)] pl-3 text-[var(--on-selected)]">
                <span className="min-w-0 truncate font-semibold">{t('business.master.filter').replace('{name}', name)}</span>
                <button
                    type="button"
                    onClick={onClear}
                    aria-label={t('business.master.remove')}
                    className="kz-press kz-press-sm relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-chip)] before:absolute before:-inset-1 before:content-['']"
                >
                    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <path d="m5.5 5.5 9 9m0-9-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                </button>
            </span>
        </div>
    );
}

// ---------- branches (§5.2 item 9) ----------

const DIRECTORY_ORDER = ['two_gis', 'google_maps', 'yandex_maps'] as const;

/** A link that opens the route: the branch's own map link, else a map search by its address. */
export function branchRouteHref(branch: Pick<PublicBranch, 'address' | 'directory_links'>): string | null {
    for (const key of DIRECTORY_ORDER) {
        const link = branch.directory_links?.[key];
        if (link) return link;
    }
    return branch.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(branch.address)}` : null;
}

export function BranchList({
    branches,
    biz,
    hours = {},
    closures = {},
    waitsFor = null,
    today,
    locale,
    formatName,
    t,
}: {
    branches: readonly PublicBranch[];
    biz: PublicBusiness;
    /** Weekly working hours by branch; a branch without any gets no lines. */
    hours?: Record<string, WeekHours>;
    closures?: Record<string, ClosurePeriod[]>;
    /** The hours and the closed days are on their way. */
    waitsFor?: PlaceToCome | null;
    /** The salon's own calendar day. */
    today: string;
    locale: VisitLocale;
    formatName: (name: string) => string;
    t: Translate;
}) {
    const iconButton = buttonStyles({ variant: 'outline', className: 'h-11 w-11 shrink-0 !p-0' });
    return (
        <ul className="space-y-2">
            {branches.map((branch) => {
                const name = formatName(branch.name);
                const route = branchRouteHref(branch);
                const phone = resolvePublicContacts(biz, branch).phone;
                const days = (week: WeekHours | undefined, closed: ClosurePeriod[] | undefined) =>
                    <BranchHours hours={week} closures={closed} today={today} locale={locale} t={t} />;
                return (
                    <li key={branch.id} className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3" data-testid="branch-row">
                        <div className="flex items-center gap-3">
                            <div className="min-w-0 flex-1">
                                <p className="kz-type-body-strong truncate text-[var(--text-primary)]">{name}</p>
                                {/* The address only when it says more than the name (audit U19: «ул. Ленина 5» twice). */}
                                {branch.address && !sameText(shortAddress(branch.address), name) ? (
                                    <p className="kz-type-caption truncate text-[var(--text-secondary)]" title={branch.address}>
                                        {shortAddress(branch.address)}
                                    </p>
                                ) : null}
                            </div>
                            {route ? (
                                <a href={route} target="_blank" rel="noreferrer noopener" aria-label={t('business.page.routeTo', 'Маршрут: {branch}').replace('{branch}', name)} className={iconButton}>
                                    <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M12 21s-7-6.2-7-11.5A7 7 0 0119 9.5C19 14.8 12 21 12 21z" />
                                        <circle cx="12" cy="9.5" r="2.5" strokeWidth={1.7} />
                                    </svg>
                                </a>
                            ) : null}
                            {phone ? (
                                <a href={phoneHref(phone)} aria-label={t('business.page.callTo', 'Позвонить: {branch}').replace('{branch}', name)} className={iconButton}>
                                    <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M5 4h3.5l1.6 4.2-2.2 1.4a11 11 0 006.5 6.5l1.4-2.2L20 15.5V19a1 1 0 01-1 1A16 16 0 014 5a1 1 0 011-1z" />
                                    </svg>
                                </a>
                            ) : null}
                        </div>
                        {waitsFor ? (
                            <WhenPresent from={waitsFor} bar={<SkeletonWord className="mt-2 h-3 w-36" />}>
                                {(page) => days(page?.hours[branch.id], page?.closures[branch.id])}
                            </WhenPresent>
                        ) : days(hours[branch.id], closures[branch.id])}
                    </li>
                );
            })}
        </ul>
    );
}

/** «Пн–Пт 09:00–20:00», «Сб 10:00–18:00», «Вс выходной» with today in ink, and the dates the branch is closed for in the next two weeks. */
function BranchHours({ hours, closures, today, locale, t }: {
    hours: WeekHours | undefined;
    closures: ClosurePeriod[] | undefined;
    today: string;
    locale: VisitLocale;
    t: Translate;
}) {
    const lines = weekHoursLines(hours, locale, today);
    const closed = closuresAheadNotices(closures, today, locale, t);
    if (!lines.length && !closed.length) return null;
    return (
        <div className="mt-2 space-y-1" data-testid="branch-hours">
            {lines.length ? (
                <dl aria-label={t('business.salon.hours')} className="kz-type-caption kz-tabular grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                    {lines.map((line) => {
                        const tone = line.today ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]';
                        return (
                            <div key={line.days} className="contents">
                                <dt className={tone}>{line.daily ? t('business.salon.hoursDaily') : line.days}</dt>
                                <dd className={tone}>{line.allDay ? t('business.salon.hoursAllDay') : line.hours ?? t('business.salon.hoursDayOff')}</dd>
                            </div>
                        );
                    })}
                </dl>
            ) : null}
            {closed.map((notice) => (
                <p key={notice.text} className="kz-type-caption text-[var(--text-primary)]" data-testid="branch-closed-ahead">{closureSentences(notice.text, notice.note)}</p>
            ))}
        </div>
    );
}

// ---------- about (§5.2 item 10) ----------

export function AboutText({ text, t }: { text: string; t: Translate }) {
    const [expanded, setExpanded] = useState(false);
    const long = text.length > 240 || text.split('\n').length > 4;
    return (
        <div>
            <p className={clsx('kz-type-body whitespace-pre-line text-[var(--text-secondary)]', !expanded && long && 'line-clamp-4')}>{text}</p>
            {long ? (
                <button
                    type="button"
                    onClick={() => setExpanded((value) => !value)}
                    aria-expanded={expanded}
                    className="kz-type-button -mx-2 mt-1 inline-flex min-h-11 items-center rounded-[var(--radius-chip)] px-2 text-[var(--accent-text)] hover:bg-[var(--surface-raised)]"
                >
                    {expanded ? t('business.page.less', 'Свернуть') : t('business.page.more', 'Ещё')}
                </button>
            ) : null}
        </div>
    );
}

// ---------- desktop side card (§3.5 SummaryBar, desktop) ----------

export function SelectionCard({
    count,
    names,
    price,
    href,
    t,
}: {
    /** «1 услуга», null with nothing chosen. */
    count: string | null;
    names: string;
    price: string | null;
    href: string | null;
    t: Translate;
}) {
    return (
        <section
            aria-label={t('business.summary.region')}
            className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-4"
            data-testid="selection-card"
        >
            <div aria-live="polite" className="kz-fade-in" key={count ?? 'empty'}>
                {count ? (
                    <>
                        <p className="kz-type-headline text-[var(--text-primary)]">{t('business.summary.selected').replace('{services}', count)}</p>
                        <p className="kz-type-caption mt-1 line-clamp-3 text-[var(--text-secondary)]">{names}</p>
                        {price ? <p className="kz-type-body-strong kz-tabular mt-2 text-[var(--text-primary)]">{price}</p> : null}
                    </>
                ) : (
                    <p className="kz-type-body text-[var(--text-secondary)]">{t('business.summary.empty')}</p>
                )}
            </div>
            {count && href ? (
                <Link
                    href={href}
                    className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true, className: 'mt-4' })}
                    data-testid="choose-time-desktop"
                >
                    {t('business.summary.chooseTime')}
                    <LinkPendingIndicator />
                </Link>
            ) : null}
        </section>
    );
}
