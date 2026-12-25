'use client';

import { formatVisitWhen } from '@shared-client/visitFormat';
import { useState } from 'react';

import { CreateBookingForm } from './CreateBookingForm';
import { OwnVisitButton } from './OwnVisitButton';
import { ReviewQrButton } from './ReviewQrButton';
import { useStaffBookingListHistory } from './useStaffBookingListHistory';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import { ImportantBadge } from '@/app/dashboard/clients/ImportantNotes';
import { usePinnedNotes } from '@/app/dashboard/clients/usePinnedNotes';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { useOpenCancelRequests } from '@/components/dashboard/useOpenCancelRequests';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { transliterate } from '@/lib/transliterate';

type Booking = {
    id: string;
    status: string;
    start_at: string;
    end_at: string;
    client_id?: string | null;
    client_name: string | null;
    client_phone: string | null;
    /** What the client asked for with this visit. */
    client_note?: string | null;
    /** 'walk_in': a visit of the live queue. */
    source?: string | null;
    services: { name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number } | null | { name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number }[];
    branches: { name: string; lat: number | null; lon: number | null; address: string | null } | null | { name: string; lat: number | null; lon: number | null; address: string | null }[];
    businesses: { name: string; slug: string | null } | null | { name: string; slug: string | null }[];
};

type Service = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    active: boolean;
    branch_id: string;
};

type Staff = {
    id: string;
    full_name: string;
    is_active: boolean;
    branch_id: string;
};

type Branch = {
    id: string;
    name: string;
    is_active: boolean;
};

export default function StaffBookingsView({
    bizId,
    staffId,
    branchId: defaultBranchId,
    upcoming,
    past,
    services,
    branches,
    financeOffSince = null,
}: {
    bizId: string;
    staffId: string;
    branchId: string | null;
    upcoming: Booking[];
    past: Booking[];
    services: Service[];
    staff: Staff[];
    branches: Branch[];
    /** The instant the day of the switch began, while «Финансы» are off. */
    financeOffSince?: string | null;
}) {
    const { t, locale } = useLanguage();
    const tz = useBusinessTimeZone();
    const { tab: listTab, setTab: setListTab } = useStaffBookingListHistory(bizId, staffId);
    const [creating, setCreating] = useState(false);
    const [openedAt] = useState(() => Date.now());
    // Without «Финансы» there is no shift to record the visit in: the master marks it here. Earlier days have sums: a manager does.
    const marksFrom = financeOffSince ? Date.parse(financeOffSince) : null;
    const canMark = (booking: Booking) => marksFrom !== null && (booking.status === 'hold' || booking.status === 'confirmed')
        && Date.parse(booking.start_at) >= marksFrom && Date.parse(booking.start_at) <= openedAt;
    const toast = useToast();
    const tab = creating ? 'create' : listTab;

    function setTab(nextTab: 'upcoming' | 'past' | 'create') {
        setCreating(nextTab === 'create');
        if (nextTab !== 'create') setListTab(nextTab);
    }

    // Используем унифицированные функции форматирования дат
    // The owner's format: «27 нояб. • 10:00–11:00» in the business zone.
    const formatVisit = (start: string, end: string): string => formatVisitWhen(start, end, locale as 'ru' | 'ky' | 'en', tz);

    function getServiceName(service: { name_ru: string; name_ky?: string | null; name_en?: string | null } | null): string {
        if (!service) return t('staff.cabinet.bookings.card.serviceDefault', 'Услуга');
        if (locale === 'ky' && service.name_ky) return service.name_ky;
        if (locale === 'en' && service.name_en) return service.name_en;
        if (locale === 'en') return transliterate(service.name_ru);
        return service.name_ru;
    }

    function formatText(text: string | null | undefined, defaultText: string): string {
        if (!text) return defaultText;
        if (locale === 'en') return transliterate(text);
        return text;
    }

    function getStatusBadge(status: string) {
        const statusMap: Record<string, { labelKey: string; className: string }> = {
            hold: { labelKey: 'staff.cabinet.status.hold', className: 'bg-[var(--status-warning-soft)] text-[var(--status-warning-text)]' },
            confirmed: { labelKey: 'staff.cabinet.status.confirmed', className: 'bg-[var(--status-info-soft)] text-[var(--status-info-text)]' },
            paid: { labelKey: 'staff.cabinet.status.paid', className: 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]' },
            cancelled: { labelKey: 'staff.cabinet.status.cancelled', className: 'bg-[var(--status-danger-soft)] text-[var(--status-danger-text)]' },
            no_show: { labelKey: 'staff.cabinet.status.noShow', className: 'bg-[var(--surface-raised)] text-[var(--text-primary)]' },
        };
        const s = statusMap[status] || { labelKey: '', className: 'bg-[var(--surface-raised)] text-[var(--text-primary)]' };
        const label = s.labelKey ? t(s.labelKey, status) : status;
        return (
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${s.className}`}>
                {label}
            </span>
        );
    }

    const bookings = tab === 'upcoming' ? upcoming : past;
    // «Важно» on the master's own bookings (client card step 2): an icon here, the text in the client card
    const pins = usePinnedNotes(bizId, tab === 'create' ? [] : bookings.map((booking) => booking.id));
    // «Не смогу принять»: sent from the booking, waiting for the managers.
    const asked = new Set(useOpenCancelRequests(bizId).map((request) => request.booking_id));

    return (
        <main className="min-h-screen bg-[var(--surface-canvas)]">
            <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
                {/* Заголовок */}
                <Card variant="elevated" className="p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div>
                            <h1 className="text-2xl font-bold sm:text-3xl text-[var(--text-primary)] mb-2">
                                {t('staff.cabinet.bookings.title', 'Мои записи')}
                            </h1>
                            <p className="text-[var(--text-secondary)]">
                                {t('staff.cabinet.bookings.subtitle', 'Управляйте своими записями')}
                            </p>
                        </div>
                        <div className="grid grid-cols-2 sm:flex sm:flex-row gap-1 sm:gap-2 bg-[var(--surface-raised)] p-1 rounded-lg">
                            <button
                                className={`min-w-0 px-2 sm:px-4 py-2 rounded-lg font-medium transition-all duration-200 text-sm sm:text-base ${
                                    tab === 'upcoming'
                                        ? 'bg-[var(--surface-card)] text-[var(--accent-text)] shadow-sm'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                                onClick={() => setTab('upcoming')}
                            >
                                <span className="sm:hidden">{t('staff.cabinet.bookings.tabs.upcomingShort', 'Предстоящие')}</span>
                                <span className="hidden sm:inline">{t('staff.cabinet.bookings.tabs.upcoming', 'Предстоящие')}</span>
                                {' '}<span>({upcoming.length})</span>
                            </button>
                            <button
                                className={`min-w-0 px-2 sm:px-4 py-2 rounded-lg font-medium transition-all duration-200 text-sm sm:text-base ${
                                    tab === 'past'
                                        ? 'bg-[var(--surface-card)] text-[var(--accent-text)] shadow-sm'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                                onClick={() => setTab('past')}
                            >
                                <span className="sm:hidden">{t('staff.cabinet.bookings.tabs.pastShort', 'Прошедшие')}</span>
                                <span className="hidden sm:inline">{t('staff.cabinet.bookings.tabs.past', 'Прошедшие')}</span>
                                {' '}<span>({past.length})</span>
                            </button>
                            <button
                                className={`min-w-0 px-2 sm:px-4 py-2 rounded-lg font-medium transition-all duration-200 text-sm sm:text-base ${
                                    tab === 'create'
                                        ? 'bg-[var(--surface-card)] text-[var(--accent-text)] shadow-sm'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                } col-span-2`}
                                onClick={() => setTab('create')}
                            >
                                <span className="sm:hidden">{t('staff.cabinet.bookings.tabs.createShort', 'Создать')}</span>
                                <span className="hidden sm:inline">{t('staff.cabinet.bookings.tabs.create', 'Создать запись')}</span>
                            </button>
                        </div>
                    </div>
                </Card>

                {financeOffSince && tab !== 'create' ? <div data-testid="own-visit-hint"><AlertBanner variant="info" message={t('sections.ownVisit.hint').replace('{date}', formatLocalizedDate(new Date(financeOffSince), locale, { day: 'numeric', month: 'long', timeZone: tz }))} compact /></div> : null}

                {tab === 'create' ? (
                    <CreateBookingForm
                        bizId={bizId}
                        staffId={staffId}
                        defaultBranchId={defaultBranchId}
                        services={services}
                        branches={branches}
                    />
                ) : bookings.length === 0 ? (
                    <Card variant="elevated" className="p-8 text-center">
                        <p className="text-[var(--text-muted)]">
                            {tab === 'upcoming' 
                                ? t('staff.cabinet.bookings.empty.upcoming', 'Нет предстоящих записей')
                                : t('staff.cabinet.bookings.empty.past', 'Нет прошедших записей')
                            }
                        </p>
                    </Card>
                ) : (
                    <div className="grid gap-4">
                        {bookings.map((booking) => {
                            const clientName = booking.client_name || booking.client_phone || t('staff.cabinet.bookings.card.clientDefault', 'Клиент');
                            const service = Array.isArray(booking.services) ? booking.services[0] : booking.services;
                            const branch = Array.isArray(booking.branches) ? booking.branches[0] : booking.branches;
                            const business = Array.isArray(booking.businesses) ? booking.businesses[0] : booking.businesses;
                            const serviceName = getServiceName(service);
                            const branchName = branch?.name 
                                ? formatText(branch.name, t('staff.cabinet.bookings.card.branchDefault', 'Филиал'))
                                : t('staff.cabinet.bookings.card.branchDefault', 'Филиал');
                            const businessName = business?.name 
                                ? formatText(business.name, t('staff.cabinet.bookings.card.businessDefault', 'Бизнес'))
                                : t('staff.cabinet.bookings.card.businessDefault', 'Бизнес');

                            return (
                                <Card key={booking.id} variant="elevated" className="p-4 sm:p-6 hover:shadow-lg transition-shadow">
                                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                                        <div className="flex-1 space-y-3 min-w-0">
                                            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                                                <h3 className="text-base sm:text-lg font-semibold text-[var(--text-primary)] break-words flex-1 min-w-0 sm:truncate">
                                                    {serviceName}
                                                </h3>
                                                <div className="flex flex-shrink-0 flex-wrap gap-1">
                                                    {getStatusBadge(booking.status)}
                                                    {asked.has(booking.id) ? (
                                                        <span className="inline-flex items-center rounded-full bg-[var(--surface-emphasis)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]" data-testid="staff-booking-asked">
                                                            {t('booking.cancelRequest.badge', 'Ждёт решения')}
                                                        </span>
                                                    ) : null}
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 text-sm">
                                                <div>
                                                    <div className="text-[var(--text-muted)] mb-1">
                                                        {t('staff.cabinet.bookings.card.time', 'Время')}
                                                    </div>
                                                    <div className="font-medium text-[var(--text-primary)]">
                                                        {formatVisit(booking.start_at, booking.end_at)}
                                                    </div>
                                                    {booking.source === 'walk_in' ? <div className="text-sm text-[var(--text-secondary)]" data-testid="booking-walk-in">{t('queue.workspace.title')}</div> : null}
                                                </div>
                                                <div>
                                                    <div className="text-[var(--text-muted)] mb-1">
                                                        {t('staff.cabinet.bookings.card.client', 'Клиент')}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                                                        {clientName}
                                                        {pins.has(booking.id) ? <ImportantBadge /> : null}
                                                    </div>
                                                    {booking.client_phone && (
                                                        <div className="text-sm text-[var(--text-secondary)]">{booking.client_phone}</div>
                                                    )}
                                                    <ClientCardLauncher
                                                        className="mt-1 block"
                                                        bizId={bizId}
                                                        clientId={booking.client_id}
                                                        clientPhone={booking.client_phone}
                                                        clientName={booking.client_name}
                                                        booking={{ id: booking.id, startAt: booking.start_at }}
                                                    />
                                                </div>
                                                <div>
                                                    <div className="text-[var(--text-muted)] mb-1">
                                                        {t('staff.cabinet.bookings.card.branch', 'Филиал')}
                                                    </div>
                                                    <div className="font-medium text-[var(--text-primary)]">{branchName}</div>
                                                </div>
                                                <div>
                                                    <div className="text-[var(--text-muted)] mb-1">
                                                        {t('staff.cabinet.bookings.card.business', 'Бизнес')}
                                                    </div>
                                                    <div className="font-medium text-[var(--text-primary)]">{businessName}</div>
                                                </div>
                                            </div>
                                            {booking.client_note ? (
                                                <div className="text-sm" data-testid="staff-booking-note">
                                                    <div className="mb-1 text-[var(--text-muted)]">{t('booking.note.team')}</div>
                                                    <div className="break-words font-medium text-[var(--text-primary)]">{booking.client_note}</div>
                                                </div>
                                            ) : null}
                                        </div>

                                        <div className="flex gap-2 sm:flex-col">
                                            {canMark(booking) ? (
                                                <OwnVisitButton bizId={bizId} bookingId={booking.id} clientName={clientName} onDone={() => toast.showSuccess(t('sections.ownVisit.done'))} />
                                            ) : null}
                                            {booking.status === 'paid' ? <ReviewQrButton bookingId={booking.id} /> : null}
                                            <Link href={`/booking/${booking.id}`} className="flex-1 sm:flex-none">
                                                <Button variant="outline" size="sm" className="w-full sm:w-auto">
                                                    {t('staff.cabinet.bookings.card.details', 'Подробнее')}
                                                </Button>
                                            </Link>
                                        </div>
                                    </div>
                                </Card>
                            );
                        })}
                    </div>
                )}
            </div>
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </main>
    );
}

