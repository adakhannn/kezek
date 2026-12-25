'use client';

import { useEffect, useState } from 'react';

import { BookingsViewTabs, CalendarDaySection } from './components/BookingsViewSections';
import { CancelRequestsPanel } from './components/CancelRequestsPanel';
import { DashboardBookingsListSection } from './components/DashboardBookingsListSection';
import { QuickDesk } from './components/QuickDesk';
import { WalkInQueuePanel } from './components/WalkInQueuePanel';
import type { BranchRow, ServiceRow, StaffRow, TabKey } from './components/bookingsViewTypes';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import { Button, buttonStyles } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { getBusinessTimezone } from '@/lib/time';

export default function AdminBookingsView({
    bizId,
    businessTz,
    services,
    staff,
    branches,
    queueEnabled = false,
    startNew = false,
}: {
    bizId: string;
    businessTz?: string | null;
    services: ServiceRow[];
    staff: StaffRow[];
    branches: BranchRow[];
    /** The live queue is on for the business (walk_in_queue_mode is not 'off'). */
    queueEnabled?: boolean;
    /** Opens on «Новая запись» (?new=1). */
    startNew?: boolean;
}) {
    const { t } = useLanguage();
    const [tab, setTab] = useState<TabKey>(startNew ? 'desk' : 'calendar');
    // The address is read once: a refresh after «К записям» must not open the form again.
    useEffect(() => {
        if (startNew) window.history.replaceState(null, '', window.location.pathname);
    }, [startNew]);
    const timezone = getBusinessTimezone(businessTz);

    // «Новая запись» is a page of its own behind the button; leaving it returns to the tab it was opened from.
    const [backTo, setBackTo] = useState<TabKey>('calendar');
    const creating = tab === 'desk';
    // Without a branch, a service or a master the form cannot be filled: the launch steps are offered instead.
    const canBook = branches.length > 0 && services.length > 0 && staff.length > 0;
    const descriptions: Record<TabKey, string> = {
        calendar: t('bookings.workspace.tab.calendarDesc', 'Обзор загрузки сотрудников и записей на выбранный день.'),
        list: t('bookings.workspace.tab.listDesc', 'Поиск по клиенту, история и статусы записей.'),
        desk: t('bookings.desk.description', 'Выберите филиал, дату, сотрудника и услугу, затем свободное время и клиента.'),
        queue: t(
            'queue.workspace.description',
            'Клиенты в зале по мастерам: позовите следующего, отметьте начало и конец визита. Место в очереди — это настоящая запись в свободное время мастера.',
        ),
    };

    return (
        <div className="space-y-5 px-3 py-4 sm:px-4 sm:py-6 lg:px-6 lg:py-8 xl:px-8">
            <BookingsToDecidePanel bizId={bizId} timeZone={timezone} />
            <CancelRequestsPanel bizId={bizId} timeZone={timezone} />
            <section className="rounded-[30px] border border-[var(--border-default)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-md)] sm:p-5 lg:p-6">
                <PageHeader
                    title={creating ? t('bookings.new', 'Новая запись') : t('bookings.title', 'Записи')}
                    description={creating && !canBook ? undefined : descriptions[tab]}
                    actions={
                        creating ? (
                            <Button type="button" variant="outline" onClick={() => setTab(backTo)}>
                                {t('bookings.new.back', 'К записям')}
                            </Button>
                        ) : (
                            <Button
                                type="button"
                                className="w-full sm:w-auto"
                                onClick={() => {
                                    setBackTo(tab);
                                    setTab('desk');
                                }}
                            >
                                {t('bookings.new', 'Новая запись')}
                            </Button>
                        )
                    }
                />

                {creating ? null : (
                    <div className="mt-5">
                        <BookingsViewTabs value={tab} onChange={setTab} showQueue={queueEnabled} />
                    </div>
                )}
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
                <WalkInQueuePanel branches={branches} services={services} team={staff} timezone={timezone} />
            )}
            {creating && !canBook && (
                <EmptyState
                    title={t('bookings.new.notReady.title', 'Сначала закончите настройку')}
                    description={t('bookings.new.notReady.text', 'Чтобы записать клиента, нужны филиал, услуга и мастер.')}
                    action={
                        <Link href="/dashboard" className={buttonStyles({ variant: 'primary', size: 'md' })}>
                            {t('bookings.new.notReady.action', 'Открыть шаги запуска')}
                        </Link>
                    }
                />
            )}
            {creating && canBook && (
                <QuickDesk
                    bizId={bizId}
                    services={services}
                    staff={staff}
                    branches={branches}
                    timezone={timezone}
                />
            )}
        </div>
    );
}
