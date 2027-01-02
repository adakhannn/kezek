import { redirect } from 'next/navigation';

import { getServerLocale, getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusChip } from '@/components/ui/StatusChip';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { readAdminBusinessList } from '@/lib/adminPanelReadService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { logError } from '@/lib/log';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

type Biz = {
    id: string;
    slug: string;
    name: string;
    owner_id: string | null;
    created_at: string | null;
    is_approved: boolean | null;
    in_catalog: boolean;
    category_names: string[];
    address: string | null;
};

export default async function Page() {
    const locale = await getServerLocale();
    const t = getT(locale);

    const supabase = await createSupabaseServerClient();

    const {
        data: { user },
        error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) redirect('/auth/sign-in?redirect=/admin/businesses');

    const { isSuperAdmin, error: roleErr } = await checkCurrentUserIsSuperAdmin(supabase, user.id);

    if (roleErr || !isSuperAdmin) {
        return <main className="p-6">403</main>;
    }

    const result = await readAdminBusinessList(supabase, createSupabaseAdminClient());

    if (!result.ok && result.error === 'list') {
        return (
            <main className="p-6">
                <div className="text-red-600">{t('admin.businesses.error.load', 'Ошибка загрузки бизнесов')}: {result.message}</div>
            </main>
        );
    }
    // FE-08: failed counts are unknown, not 0.
    if (!result.ok) {
        logError('AdminBusinessesPage', 'Failed to count branches or staff', { error: result.message });
        return <LoadFailedNotice page />;
    }

    const list: Biz[] = result.items;
    const ownersMap = new Map(result.items.map((b) => [b.owner_id ?? '', b.owner_name ?? '—']));
    const branchesCount = new Map(result.items.map((b) => [b.id, b.branches_count]));
    const staffCount = new Map(result.items.map((b) => [b.id, b.staff_count]));

    const approvedCount = (list ?? []).filter((b) => b.is_approved === true).length;
    const totalCount = (list ?? []).length;

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('admin.businesses.title', 'Бизнесы')}
                description={t('admin.businessesList.summary', 'Всего: {total} • Одобрено: {approved}').replace('{total}', String(totalCount)).replace('{approved}', String(approvedCount))}
            />
            {!list || list.length === 0 ? (
                <EmptyState
                    icon={
                        <svg className="h-10 w-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                        </svg>
                    }
                    title={t('admin.businesses.empty.title', 'Пока нет бизнесов')}
                    description={t('admin.businesses.empty.description', 'Создайте первый бизнес, чтобы начать работу')}
                />
            ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {(list ?? []).map((b: Biz) => {
                        const ownerName = b.owner_id ? ownersMap.get(b.owner_id) ?? '—' : '—';
                        const branches = branchesCount.get(b.id) || 0;
                        const staff = staffCount.get(b.id) || 0;
                        const categories = b.category_names;

                        return (
                            <Card key={b.id} variant="elevated" padding="lg" className="transition-shadow hover:shadow-[var(--shadow-lg)]">
                                <div className="mb-4 flex items-start justify-between gap-3">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="type-section-title text-gray-900 dark:text-gray-100">{b.name}</h3>
                                        <p className="mt-1 font-mono text-sm text-gray-500 dark:text-gray-400">{b.slug}</p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1.5">
                                        <StatusChip
                                            status={b.is_approved ? 'approved' : 'pending'}
                                            label={
                                                b.is_approved
                                                    ? t('admin.businesses.status.approved', 'Одобрен')
                                                    : t('admin.businesses.status.moderation', 'На модерации')
                                            }
                                        />
                                        {b.is_approved && !b.in_catalog ? <Badge variant="neutral" size="sm">{t('admin.businesses.status.linkOnly')}</Badge> : null}
                                    </div>
                                </div>

                                {categories.length > 0 ? (
                                    <div className="mb-4 flex flex-wrap gap-1.5">
                                        {categories.slice(0, 3).map((cat) => (
                                            <Badge key={cat} variant="accent" size="sm">
                                                {cat}
                                            </Badge>
                                        ))}
                                        {categories.length > 3 ? (
                                            <Badge variant="neutral" size="sm">
                                                +{categories.length - 3}
                                            </Badge>
                                        ) : null}
                                    </div>
                                ) : null}

                                {b.address ? (
                                    <div className="mb-4 flex items-start gap-2 text-sm text-gray-600 dark:text-gray-400">
                                        <svg className="mt-0.5 h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                                        </svg>
                                        <span className="line-clamp-1">{b.address}</span>
                                    </div>
                                ) : null}

                                <div className="mb-4 flex items-center gap-4 text-sm text-gray-600 dark:text-gray-400">
                                    <div className="flex items-center gap-1">
                                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                                        </svg>
                                        <span>{t('admin.businesses.stats.branches').replace('{count}', String(branches))}</span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                                        </svg>
                                        <span>{t('admin.businesses.stats.staff').replace('{count}', String(staff))}</span>
                                    </div>
                                </div>

                                <div className="mb-4 text-sm">
                                    <span className="text-gray-500 dark:text-gray-400">{t('admin.businesses.owner.label', 'Владелец')}: </span>
                                    <span className="font-medium text-gray-900 dark:text-gray-100">{ownerName}</span>
                                </div>

                                <div className="mb-4 text-xs text-gray-500 dark:text-gray-400">
                                    {t('admin.businesses.created', 'Создан')}: {b.created_at === null ? '—' : formatLocalizedDate(new Date(b.created_at), locale, {
                                        year: 'numeric',
                                        month: 'long',
                                        day: 'numeric',
                                        timeZone: 'Asia/Bishkek',
                                        })}
                                </div>

                                <div className="border-t border-gray-200 pt-4 dark:border-gray-700">
                                    <Link href={`/admin/businesses/${b.id}`} className={buttonStyles({ fullWidth: true, size: 'sm' })}>
                                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                        </svg>
                                        <span>{t('admin.businesses.open', 'Открыть')}</span>
                                    </Link>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

