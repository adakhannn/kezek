// apps/web/src/app/admin/businesses/[id]/branches/page.tsx

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { DeleteBranchButton } from '@/components/admin/branches/DeleteBranchButton';
import Link from '@/components/ui/IntentLink';
import { readAdminBusinessBranches } from '@/lib/adminPanelReadService';
import { readPlanAccess } from '@/lib/billing/planAccess';
import { logError } from '@/lib/log';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

export const dynamic = 'force-dynamic';
type RouteParams = { id: string };
export default async function BranchesPage({ params }: { params: Promise<RouteParams> }) {
    const { id } = await params;
    const t = await getT();

    const supa = await createSupabaseServerClient();

    const { data: { user } } = await supa.auth.getUser();
    if (!user) return <div className="p-4">{t('admin.catalog.common.notAuthorized', 'Не авторизован')}</div>;
    const { data: isSuper, error: eSuper } = await supa.rpc('is_super_admin');
    if (eSuper) return <div className="p-4">{t('admin.catalog.common.error', 'Ошибка: {message}').replace('{message}', eSuper.message)}</div>;
    if (!isSuper) return <div className="p-4">{t('admin.catalog.common.noAccess', 'Нет доступа')}</div>;

    const admin = createSupabaseAdminClient();
    const [result, access] = await Promise.all([readAdminBusinessBranches(admin, id), readPlanAccess(admin, id)]);

    // FE-08: a failed read is an error, not "not found" or "no branches yet".
    if (!result.ok && result.error === 'load') {
        logError('AdminBranchesPage', 'Failed to load business branches', { bizId: id, error: result.message });
        return <LoadFailedNotice page />;
    }
    if (!result.ok) return <div className="p-4">{t('admin.catalog.common.businessNotFound', 'Бизнес не найден')}</div>;
    const { business: biz, branches } = result;
    // The effective limit: the plan's after launch, at least the manual one (private.business_branch_limit).
    const branchLimit = access?.limits.branches ?? biz.branch_limit;

    return (
        <div className="space-y-6">
            {/* Заголовок */}
            <div className="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-lg border border-gray-200 dark:border-gray-700">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                        <h1 className="text-3xl font-bold text-[var(--text-primary)] mb-2">
                            {t('admin.branchesPage.title', 'Филиалы')}
                        </h1>
                        <p className="text-sm text-gray-600 dark:text-gray-400">
                            {t('admin.catalog.common.businessLabel', 'Бизнес:')}{' '}<span className="font-medium text-gray-900 dark:text-gray-100">{biz.name}</span>
                        </p>
                        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                            {t('admin.branchesPage.used', 'Использовано филиалов: {count} из {limit}').replace('{count}', String(branches?.length ?? 0)).replace('{limit}', String(branchLimit))}
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Link
                            href={`/admin/businesses/${biz.id}`}
                            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all duration-200"
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            {t('admin.catalog.common.toBusiness', 'К бизнесу')}
                        </Link>
                        {(branches?.length ?? 0) < branchLimit ? <Link
                            href={`/admin/businesses/${biz.id}/branches/new`}
                            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-gradient-to-r from-indigo-600 to-pink-600 text-white rounded-lg hover:shadow-lg transition-all duration-200"
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                            {t('admin.branchesPage.newTitle', 'Новый филиал')}
                        </Link> : <span className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{t('admin.branchesPage.limitBadge', 'Лимит достигнут')}</span>}
                    </div>
                </div>
            </div>

            {/* Список филиалов */}
            {branches && branches.length > 0 ? (
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {branches.map((branch) => (
                        <div
                            key={branch.id}
                            className="bg-white dark:bg-gray-800 rounded-xl p-6 border border-gray-200 dark:border-gray-700 shadow-sm hover:shadow-md transition-all duration-200"
                        >
                            <div className="flex items-start justify-between mb-4">
                                <div className="flex-1">
                                    <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">
                                        {branch.name}
                                    </h3>
                                    {branch.is_active ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300">
                                            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                                                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                                            </svg>
                                            {t('admin.branchesPage.active', 'Активен')}
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-300">
                                            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                                                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                                            </svg>
                                            {t('admin.branchesPage.inactive', 'Выключен')}
                                        </span>
                                    )}
                                </div>
                            </div>

                            {branch.address && (
                                <div className="mb-4 flex items-start gap-2 text-sm text-gray-600 dark:text-gray-400">
                                    <svg className="w-4 h-4 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                                    </svg>
                                    <span className="line-clamp-2">{branch.address}</span>
                                </div>
                            )}

                            {branch.created_at && (
                                <div className="mb-4 text-xs text-gray-500 dark:text-gray-400">
                                    {t('admin.branchesPage.created', 'Создан: {date}').replace('{date}', new Date(branch.created_at).toLocaleDateString('ru-RU', {
                                        timeZone: 'Asia/Bishkek',
                                        year: 'numeric',
                                        month: 'short',
                                        day: 'numeric',
                                    }))}
                                </div>
                            )}

                            <div className="flex items-center gap-2 pt-4 border-t border-gray-200 dark:border-gray-700">
                                <Link
                                    href={`/admin/businesses/${biz.id}/branches/${branch.id}`}
                                    className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all duration-200"
                                >
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                    </svg>
                                    {t('admin.branchesPage.edit', 'Редактировать')}
                                </Link>
                                <DeleteBranchButton bizId={biz.id} branchId={branch.id} name={branch.name} />
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="bg-white dark:bg-gray-800 rounded-2xl p-12 border border-gray-200 dark:border-gray-700 shadow-lg text-center">
                    <svg className="w-16 h-16 mx-auto text-gray-400 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                    </svg>
                    <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">{t('admin.branchesPage.emptyTitle', 'Филиалов пока нет')}</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
                        {t('admin.branchesPage.emptyDescription', 'Создайте первый филиал для бизнеса «{name}»').replace('{name}', biz.name)}
                    </p>
                    {(branches?.length ?? 0) < branchLimit ? <Link
                        href={`/admin/businesses/${biz.id}/branches/new`}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-indigo-600 to-pink-600 text-white rounded-lg hover:shadow-lg transition-all duration-200 text-sm font-medium"
                    >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        {t('admin.branchesPage.create', 'Создать филиал')}
                    </Link> : null}
                </div>
            )}
        </div>
    );
}
