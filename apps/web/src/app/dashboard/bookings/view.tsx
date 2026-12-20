'use client';

import { useMemo, useState } from 'react';

import { BookingsViewTabs, CalendarDaySection } from './components/BookingsViewSections';
import { CancelRequestsPanel } from './components/CancelRequestsPanel';
import { DashboardBookingsListSection } from './components/DashboardBookingsListSection';
import { QuickDesk } from './components/QuickDesk';
import { WalkInQueuePanel } from './components/WalkInQueuePanel';
import type { BranchRow, ServiceRow, StaffRow, TabKey } from './components/bookingsViewTypes';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import { PageHeader } from '@/components/ui/PageHeader';
import { getBusinessTimezone } from '@/lib/time';

export default function AdminBookingsView({
    bizId,
    businessTz,
    services,
    staff,
    branches,
    queueEnabled = false,
}: {
    bizId: string;
    businessTz?: string | null;
    services: ServiceRow[];
    staff: StaffRow[];
    branches: BranchRow[];
    /** The live queue is on for the business (walk_in_queue_mode is not 'off'). */
    queueEnabled?: boolean;
}) {
    const { t } = useLanguage();
    const [tab, setTab] = useState<TabKey>('calendar');
    const timezone = getBusinessTimezone(businessTz);

    const tabMeta = useMemo(() => {
        if (tab === 'queue') {
            return {
                title: t('queue.workspace.title', 'Живая очередь'),
                description: t(
                    'queue.workspace.description',
                    'Клиенты в зале по мастерам: позовите следующего, отметьте начало и конец визита. Место в очереди — это настоящая запись в свободное время мастера.',
                ),
            };
        }
        if (tab === 'desk') {
            return {
                title: t('bookings.workspace.tab.quickdesk', 'QuickDesk'),
                description: t(
                    'bookings.workspace.tab.quickdeskDesc',
                    'Операторский режим для быстрой записи у стойки: клиент, услуга, мастер и ближайший слот без лишних переходов.',
                ),
            };
        }

        if (tab === 'list') {
            return {
                title: t('bookings.workspace.tab.list', 'Список и история'),
                description: t(
                    'bookings.workspace.tab.listDesc',
                    'Поиск, история, статусы и ручная обработка бронирований в одном рабочем списке.',
                ),
            };
        }

        return {
            title: t('bookings.workspace.tab.calendar', 'Сегодня и календарь дня'),
            description: t(
                'bookings.workspace.tab.calendarDesc',
                'Дневной обзор по мастерам и времени, чтобы команда быстро видела загрузку и свободные окна.',
            ),
        };
    }, [tab, t]);

    return (
        <div className="space-y-5 px-3 py-4 sm:px-4 sm:py-6 lg:px-6 lg:py-8 xl:px-8">
            <BookingsToDecidePanel bizId={bizId} timeZone={timezone} />
            <CancelRequestsPanel bizId={bizId} timeZone={timezone} />
            <section className="rounded-[30px] border border-[var(--border-default)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-md)] sm:p-5 lg:p-6">
                <PageHeader
                    title={t('bookings.title', 'Записи')}
                    description={t(
                        'bookings.subtitle',
                        'День, все записи и быстрая запись у стойки',
                    )}
                />

                <div className="mt-5">
                    <BookingsViewTabs value={tab} onChange={setTab} showQueue={queueEnabled} />
                </div>

                <div className="mt-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
                    <h2 className="type-section-title text-[var(--text-primary)]">{tabMeta.title}</h2>
                    <p className="type-body mt-1 text-[var(--text-muted)]">{tabMeta.description}</p>
                </div>
            </section>

            {tab === 'calendar' && (
                <CalendarDaySection bizId={bizId} staff={staff} branches={branches} timezone={timezone} />
            )}
            {tab === 'list' && (
                <DashboardBookingsListSection
                    bizId={bizId}
                    branches={branches}
                    timezone={timezone}
                />
            )}
            {tab === 'queue' && queueEnabled && (
                <WalkInQueuePanel branches={branches} services={services} timezone={timezone} />
            )}
            {tab === 'desk' && (
                <QuickDesk
                    bizId={bizId}
                    services={services}
                    staff={staff}
                    branches={branches}
                    onTabChange={setTab}
                    timezone={timezone}
                />
            )}
        </div>
    );
}
