import { redirect } from 'next/navigation';

import { BookingsClientWrapper } from './BookingsClientWrapper';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import Link from '@/components/ui/IntentLink';
import { getBizContextForManagers, BizAccessError } from '@/lib/authBiz'; // <-- твой рабочий хелпер
import { readWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function Page() {
    try {
        const { supabase, bizId, business } = await getBizContextForManagers();

        // 1) Данные для страницы (ВАЖНО: branch_id у services и staff)
        const [
            { data: services, error: servicesError },
            { data: staff, error: staffError },
            { data: branches, error: branchesError },
        ] = await Promise.all([
            supabase
                .from('services')
                .select('id,name_ru,name_ky,name_en,duration_min,price_from,price_to,active,branch_id')
                .eq('biz_id', bizId)
                .eq('active', true)
                .order('name_ru'),

            supabase
                .from('staff')
                .select('id,full_name,is_active,branch_id')
                .eq('biz_id', bizId)
                .eq('is_active', true)
                .order('full_name'),

            supabase
                .from('branches')
                .select('id,name,is_active')
                .eq('biz_id', bizId)
                .eq('is_active', true)
                .order('name'),
        ]);

        // FE-08: failed option lists are an error, not "no masters" / "no services".
        if (servicesError || staffError || branchesError) {
            logError('DashboardBookingsPage', 'Failed to load booking options', { bizId, servicesError, staffError, branchesError });
            return <LoadFailedNotice page />;
        }

        // The live queue tab when the business turned the queue on. A failed read is not «off»: the tab stays, and the board
        // it opens reads the settings again and shows its own error.
        // When the queue was turned off with tickets still active, the tab stays until they are served.
        const admin = getServiceClient();
        const [walkInQueue, activeTickets] = await Promise.all([
            readWalkInQueueSettings(admin, bizId),
            admin.from('walk_in_queue_entries').select('id', { count: 'exact', head: true })
                .eq('biz_id', bizId).in('status', ['waiting', 'called', 'serving']),
        ]);
        if (activeTickets.error) logError('DashboardBookingsPage', 'Failed to count active queue tickets', { bizId, error: activeTickets.error });
        const queueEnabled = !walkInQueue || walkInQueue.mode !== 'off' || Boolean(activeTickets.error) || (activeTickets.count ?? 0) > 0;

        // Вкладка «Список» сама загружает страницы через dashboard_bookings_page (FE-03): прежняя
        // SSR-страница без фильтра (с отменёнными, без имён клиентов) только мелькала под «Загрузка...».

        return (
            <BookingsClientWrapper
                bizId={bizId}
                businessTz={business?.tz || null}
                services={services || []}
                staff={staff || []}
                branches={branches || []}
                queueEnabled={queueEnabled}
            />
        );
    } catch (e: unknown) {
        if (e instanceof BizAccessError) {
            if (e.code === 'NOT_AUTHENTICATED') {
                redirect('/auth/sign-in?redirect=/dashboard/bookings');
            }
            if (e.code === 'NO_BIZ_ACCESS') {
                const t = await getT();
                return (
                    <main className="p-6">
                        <h1 className="text-xl font-semibold mb-2">
                            {t('dashboard.bookings.noAccess.title', 'Нет доступа к кабинету')}
                        </h1>
                        <p className="text-sm text-[var(--text-secondary)] mb-4">
                            {t(
                                'dashboard.bookings.noAccess.description',
                                'У вашей учётной записи нет ролей owner / admin / manager ни в одном бизнесе.',
                            )}
                        </p>
                        <div className="flex flex-wrap gap-3">
                            <Link
                                href="/cabinet"
                                className="text-sm font-medium text-[var(--accent-text)] hover:text-[var(--text-secondary)]"
                            >
                                {t('header.myBookings', 'Мои записи')}
                            </Link>
                            <Link
                                href="/staff"
                                className="text-sm font-medium text-[var(--accent-text)] hover:text-[var(--text-secondary)]"
                            >
                                {t('header.staffCabinet', 'Работа')}
                            </Link>
                        </div>
                    </main>
                );
            }
        } else if (e instanceof Error) {
            // Fallback по старым строковым сообщениям
            if (e.message === 'UNAUTHORIZED') {
                redirect('/auth/sign-in?redirect=/dashboard/bookings');
            }
            if (e.message === 'NO_BIZ_ACCESS') {
                const t = await getT();
                return (
                    <main className="p-6">
                        <h1 className="text-xl font-semibold mb-2">
                            {t('dashboard.bookings.noAccess.title', 'Нет доступа к кабинету')}
                        </h1>
                        <p className="text-sm text-[var(--text-secondary)] mb-4">
                            {t(
                                'dashboard.bookings.noAccess.description',
                                'У вашей учётной записи нет ролей owner / admin / manager ни в одном бизнесе.',
                            )}
                        </p>
                        <div className="flex flex-wrap gap-3">
                            <Link
                                href="/cabinet"
                                className="text-sm font-medium text-[var(--accent-text)] hover:text-[var(--text-secondary)]"
                            >
                                {t('header.myBookings', 'Мои записи')}
                            </Link>
                            <Link
                                href="/staff"
                                className="text-sm font-medium text-[var(--accent-text)] hover:text-[var(--text-secondary)]"
                            >
                                {t('header.staffCabinet', 'Работа')}
                            </Link>
                        </div>
                    </main>
                );
            }
        }
        // Другие ошибки: the cause goes to the log; the page says so in the user's language.
        logError('DashboardBookingsPage', 'Failed to load the bookings page', e);
        return <LoadFailedNotice page />;
    }
}
