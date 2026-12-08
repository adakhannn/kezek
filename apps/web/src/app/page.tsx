import { isSpecialtySlug } from '@shared-client/rankings';
import { publicReviewRating, reviewCountForm } from '@shared-client/reviewRating';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties } from 'react';

import { AudienceCatalogBar, AudienceCatalogEmpty } from './_components/AudienceControls';
import { HomeEmptyState, HomeHeader, HomeIntro } from './_components/HomeClientComponents';
import { getT, getServerLocale, type I18nKey } from './_components/i18n/server';

import { SalonCover } from '@/components/ui/SalonCover';
import { SalonLogo } from '@/components/ui/SalonLogo';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { HomeViewTracker } from '@/lib/analyticsTrackEvent';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { logWarn } from '@/lib/log';
import { publicBusinessSearchFilter } from '@/lib/publicBusinessSearchFilter';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';
import { loadPublicCategoryLabels, publicCategoryLabel } from '@/lib/publicCategoryLabels';
import { specialtyBusinessIds } from '@/lib/publicSpecialties';
import { generateAlternates } from '@/lib/seo';
import { shortAddress } from '@/lib/shortAddress';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

const PAGE_SIZE = 9;

/** `specialty` (direction C tiles, package S5): a specialties.slug; an unknown value is ignored. */
type SearchParams = { q?: string; cat?: string; page?: string; specialty?: string };

export async function generateMetadata(): Promise<Metadata> {
    const locale = await getServerLocale();
    const t = getT(locale);

    return {
        title: t('home.seo.title'),
        description: t('home.seo.description'),
        alternates: generateAlternates('/'),
    };
}

type Business = {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    categories: string[] | null;
    /** Public review rating (docs/RATINGS_V2.md §1); NULL below three reviews. */
    review_avg: number | null;
    review_count: number;
    logo_url?: string | null;
    /** 16:9 cover photo, `null` without one («Обложка салона» in the redesign plan). */
    cover_url?: string | null;
    branch_count?: number;
};

type BranchSummary = {
    id: string;
    biz_id: string;
};

type Locale = 'ru' | 'ky' | 'en';
type Translator = <K extends I18nKey>(key: K, fallback?: string) => string;

/**
 * Home (client design §4.1): the hero line, search, the audience switch and categories, then the
 * salon list right away; secondary entry points and the business row after it.
 */
export default async function Home({
    searchParams,
}: {
    searchParams?: Promise<SearchParams>;
}) {
    const { q = '', cat = '', page = '1', specialty: specialtyParam = '' } = (await searchParams) ?? {};
    const specialty = isSpecialtySlug(specialtyParam) ? specialtyParam : '';
    const pageNum = Math.max(1, Number.parseInt(page || '1', 10));
    const locale = await getServerLocale();
    const t = getT(locale);
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the cookie or the profile; links need not carry it.
    const viewer = await resolveViewerAudience();

    let total = 0;
    let pages = 1;
    let typedBusinesses: Business[] = [];
    let categoriesAvailable: string[] = [];
    let categoryLabels: Record<string, string> = {};
    let serviceUnavailable = false;

    try {
        const supabase = await createSupabaseServerClient();
        // Only businesses a client can really book (package 3): no empty salons in the catalog.
        // With a chosen side, only those with services for it.
        const bookable = await loadBookableBusinessIds(supabase, viewer.audience);
        if (!bookable.ok) {
            throw bookable.error;
        }
        // A specialty tile: only salons with an active service of that specialty for the chosen side.
        let catalogIds = bookable.ids;
        if (specialty) {
            const narrowed = await specialtyBusinessIds(supabase, catalogIds, specialty, viewer.audience);
            if (!narrowed.ok) {
                throw narrowed.error;
            }
            catalogIds = narrowed.ids;
        }

        let query = supabase
            .from('businesses')
            .select('id,slug,name,address,categories,review_avg,review_count,logo_url,cover_url', { count: 'exact' })
            .eq('is_approved', true)
            .in('id', catalogIds);

        if (q) {
            query = query.or(publicBusinessSearchFilter(q));
        }

        if (cat) {
            query = query.contains('categories', [cat]);
        }

        const from = (pageNum - 1) * PAGE_SIZE;
        const to = from + PAGE_SIZE - 1;

        query = query
            .range(from, to)
            .order('review_avg', { ascending: false, nullsFirst: false })
            .order('review_count', { ascending: false })
            .order('name', { ascending: true });

        const { data: businesses, count, error: businessesError } = await query;

        if (businessesError) {
            throw businessesError;
        }

        total = count ?? 0;
        pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
        typedBusinesses = (businesses as Business[] | null) ?? [];

        if (typedBusinesses.length > 0) {
            const bizIds = typedBusinesses.map((business) => business.id);

            const { data: branchesData, error: branchesError } = await supabase
                .from('branches')
                .select('id, biz_id')
                .in('biz_id', bizIds)
                .eq('is_active', true);

            if (branchesError) {
                throw branchesError;
            }

            const branchCounts = new Map<string, number>();
            for (const branch of (branchesData ?? []) as BranchSummary[]) {
                branchCounts.set(branch.biz_id, (branchCounts.get(branch.biz_id) ?? 0) + 1);
            }
            typedBusinesses.forEach((business) => {
                business.branch_count = branchCounts.get(business.id) ?? 0;
            });
        }

        categoriesAvailable = Array.from(
            new Set(
                typedBusinesses
                    .flatMap((business) => business.categories ?? [])
                    .filter(Boolean),
            ),
        ).sort();
        categoryLabels = await loadPublicCategoryLabels(supabase, [...categoriesAvailable, cat]);

    } catch (error) {
        serviceUnavailable = true;
        logWarn('Home', 'Marketplace data is unavailable', error);
    }

    const filtered = Boolean(q || cat || specialty);

    return (
        <div className="min-h-screen">
            <HomeViewTracker />
            <div className="mx-auto flex w-full max-w-[70rem] flex-col gap-8 px-4 pb-12 pt-6 sm:px-6 sm:pt-10 lg:px-8">
                <section className="space-y-5">
                    <HomeIntro />
                    <HomeHeader
                        q={q}
                        cat={cat}
                        categories={categoriesAvailable}
                        categoryLabels={categoryLabels}
                        totalResults={total}
                    />
                    <AudienceCatalogBar initial={viewer.audience} signedIn={viewer.signedIn} />
                </section>

                <section aria-labelledby="home-salons-title" className="space-y-4">
                    <h2 id="home-salons-title" className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                        {filtered && typedBusinesses.length > 0
                            ? t('home.list.titleCount', 'Салоны · {count}').replace('{count}', String(total))
                            : t('home.list.title', 'Салоны')}
                    </h2>

                    {typedBusinesses.length > 0 ? (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {typedBusinesses.map((business, index) => (
                                <SalonCard
                                    key={business.id}
                                    business={business}
                                    index={index}
                                    t={t}
                                    locale={locale}
                                    categoryLabels={categoryLabels}
                                />
                            ))}
                        </div>
                    ) : serviceUnavailable ? (
                        <section
                            role="alert"
                            data-testid="marketplace-service-unavailable"
                            className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-8 text-center"
                        >
                            <h3 className="text-[1.0625rem] font-semibold text-[var(--text-primary)]">{t('home.unavailable.title', 'Каталог временно недоступен')}</h3>
                            <p className="mx-auto mt-2 max-w-md text-[15px] leading-[22px] text-[var(--text-secondary)]">
                                {t('home.unavailable.description', 'Не удалось загрузить данные. Обновите страницу или попробуйте ещё раз позже.')}
                            </p>
                            <a href={filtered ? `/?${new URLSearchParams({ ...(q ? { q } : {}), ...(cat ? { cat } : {}), ...(specialty ? { specialty } : {}) }).toString()}` : '/'} className={buttonStyles({ variant: 'outline', className: 'mt-5' })}>
                                {t('home.unavailable.retry', 'Обновить')}
                            </a>
                        </section>
                    ) : viewer.audience && !filtered ? (
                        <AudienceCatalogEmpty audience={viewer.audience} signedIn={viewer.signedIn} />
                    ) : (
                        <HomeEmptyState q={q} cat={cat} />
                    )}

                    <Pagination q={q} cat={cat} specialty={specialty} page={pageNum} pages={pages} t={t} />
                </section>

                <nav aria-label={t('home.more.map', 'Салоны на карте')} className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                    <RowLink href="/map" label={t('home.more.map', 'Салоны на карте')} />
                    <RowLink href="/top" label={t('ratings.nav.top', 'Лучшие мастера')} divided />
                </nav>

                <p className="flex flex-wrap items-center gap-x-2 text-[15px] text-[var(--text-secondary)]">
                    <span>{t('home.business.row', 'Вы владелец салона?')}</span>
                    <Link
                        href="/business/apply"
                        className="inline-flex min-h-11 items-center font-medium text-[var(--accent-text)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    >
                        {t('home.business.rowAction', 'Подключить Kezek')}
                    </Link>
                </p>
            </div>
        </div>
    );
}

function RowLink({ href, label, divided = false }: { href: string; label: string; divided?: boolean }) {
    return (
        <Link
            href={href}
            className={`kz-select flex min-h-14 items-center justify-between gap-3 px-4 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${divided ? 'border-t border-[var(--border-subtle)]' : ''}`}
        >
            <span>{label}</span>
            <svg className="h-5 w-5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M9 5l7 7-7 7" />
            </svg>
        </Link>
    );
}

/**
 * A salon card (client design §4.1): logo, name, rating or «Новый салон», categories and branch
 * count, the short address; the whole card opens the salon, «Записаться» opens the flow. No phone.
 */
function SalonCard({
    business,
    index,
    t,
    locale,
    categoryLabels,
}: {
    locale: Locale;
    business: Business;
    index: number;
    t: Translator;
    categoryLabels: Record<string, string>;
}) {
    const rating = publicReviewRating(business);
    const reviews = t(`ratings.reviews.${reviewCountForm(rating.count, locale)}` as I18nKey, '{count}').replace('{count}', String(rating.count));
    const branchCount = business.branch_count ?? 0;
    const bookable = branchCount > 0;
    const categories = (business.categories ?? []).slice(0, 2).map((category) => publicCategoryLabel(categoryLabels, category));
    const meta = [
        ...categories,
        branchCount > 1
            ? t(`home.card.branches.${bookingCountForm(branchCount, locale)}` as I18nKey, '{count}').replace('{count}', String(branchCount))
            : null,
    ].filter(Boolean).join(' · ');
    const address = shortAddress(business.address);

    return (
        <article
            className="kz-enter group relative flex min-w-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] transition-[border-color] duration-[var(--motion-select)] hover:border-[var(--selected-border)]"
            style={{ '--kz-i': Math.min(index, 5) } as CSSProperties}
            data-testid="salon-card"
        >
            <SalonCover coverUrl={business.cover_url} eager={index === 0} />
            <div className="flex flex-1 flex-col gap-4 p-4">
                <div className="flex min-w-0 items-start gap-3">
                    <SalonLogo name={business.name} logoUrl={business.logo_url} size="md" />
                    <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-start justify-between gap-2">
                            <h3 className="line-clamp-2 min-w-0 break-words text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                                {/* The name link covers the whole card; «Записаться» sits above it. */}
                                <Link
                                    href={`/b/${business.slug}`}
                                    className="after:absolute after:inset-0 after:rounded-[var(--radius-card)] after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--focus-ring)]"
                                >
                                    {business.name}
                                </Link>
                            </h3>
                            {rating.kind === 'rated' ? (
                                <span
                                    className="kz-tabular inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-[var(--text-primary)]"
                                    aria-label={t('ratings.a11y.rated', 'Оценка {value} из 5, {reviews}').replace('{value}', rating.label).replace('{reviews}', reviews)}
                                >
                                    <span aria-hidden="true" className="text-[var(--status-warning)]">★</span>
                                    {rating.label}
                                </span>
                            ) : null}
                        </div>
                        {rating.kind !== 'rated' ? (
                            <p className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-muted)]">{t('home.card.newSalon', 'Новый салон')}</p>
                        ) : null}
                        {meta ? <p className="mt-0.5 truncate text-sm text-[var(--text-secondary)]">{meta}</p> : null}
                        {address ? (
                            <p className="mt-0.5 truncate text-sm text-[var(--text-secondary)]" title={business.address ?? undefined}>
                                {address}
                            </p>
                        ) : null}
                    </div>
                </div>

                {bookable ? (
                    <div className="relative z-10 mt-auto">
                        <Link href={`/b/${business.slug}/booking`} className={buttonStyles({ variant: 'outline', size: 'md' })}>
                            {t('home.card.book', 'Записаться')}
                        </Link>
                    </div>
                ) : (
                    <p className="mt-auto text-sm text-[var(--text-muted)]">
                        {t('booking.step1.noBranches', 'Онлайн-запись пока недоступна.')}
                    </p>
                )}
            </div>
        </article>
    );
}

function Pagination({
    q,
    cat,
    specialty,
    page,
    pages,
    t,
}: {
    q: string;
    cat: string;
    specialty: string;
    page: number;
    pages: number;
    t: Translator;
}) {
    if (pages <= 1) {
        return null;
    }

    const mk = (nextPage: number) =>
        `/?page=${nextPage}${q ? `&q=${encodeURIComponent(q)}` : ''}${cat ? `&cat=${encodeURIComponent(cat)}` : ''}${specialty ? `&specialty=${encodeURIComponent(specialty)}` : ''}`;

    const disabledClass = 'pointer-events-none opacity-50';

    return (
        <nav className="flex items-center justify-between gap-3 pt-2">
            <Link
                href={page <= 1 ? '#' : mk(page - 1)}
                aria-disabled={page <= 1}
                className={buttonStyles({ variant: 'outline', className: page <= 1 ? disabledClass : undefined })}
            >
                {t('home.pagination.prev', '← Назад')}
            </Link>

            <span className="kz-tabular text-sm text-[var(--text-secondary)]">
                {t('home.pagination.page', 'Страница {page}').replace('{page}', String(page))} {t('home.pagination.of', 'из {pages}').replace('{pages}', String(pages))}
            </span>

            <Link
                href={page >= pages ? '#' : mk(page + 1)}
                aria-disabled={page >= pages}
                className={buttonStyles({ variant: 'outline', className: page >= pages ? disabledClass : undefined })}
            >
                {t('home.pagination.next', 'Вперёд →')}
            </Link>
        </nav>
    );
}
