'use client';

import { filterServicesForStaff, resolveScheduleContext } from '@core-domain/schedule';
import { addDays } from 'date-fns';
import { useMemo, useState } from 'react';

import { QuickDeskBookingFields } from './QuickDeskBookingFields';
import { QuickDeskClientSection } from './QuickDeskClientSection';
import { useQuickBooking } from './useQuickBooking';
import { useQuickDeskClient } from './useQuickDeskClient';
import { useQuickDeskSlots } from './useQuickDeskSlots';
import { useServiceStaffMap } from './useServiceStaffMap';
import { useTemporaryTransfers } from './useTemporaryTransfers';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { logDebug } from '@/lib/log';
import { formatDateInTz, todayStringInTz } from '@/lib/time';

type ServiceRow = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from?: number | null;
    price_to?: number | null;
    branch_id: string;
};

type StaffRow = { id: string; full_name: string; branch_id: string };
type BranchRow = { id: string; name: string };

type QuickDeskProps = {
    timezone: string;
    bizId: string;
    services: ServiceRow[];
    staff: StaffRow[];
    branches: BranchRow[];
};

export function QuickDesk({
    timezone,
    bizId,
    services,
    staff,
    branches,
}: QuickDeskProps) {
    const { t } = useLanguage();
    const toast = useToast();
    // The only branch is not a choice.
    const [branchId, setBranchId] = useState<string>(() => (branches.length === 1 ? branches[0].id : ''));
    const [pickedServiceId, setPickedServiceId] = useState<string>('');
    const [pickedStaffId, setPickedStaffId] = useState<string>('');
    const [date, setDate] = useState<string>(() => todayStringInTz(timezone));

    const { rows: temporaryTransfers, error: transfersError, loading: transfersLoading, retry: retryTransfers } = useTemporaryTransfers(bizId, date, staff);
    const { serviceToStaffMap, error: serviceStaffError, retry: retryServiceStaff } = useServiceStaffMap(staff);

    const staffForSchedule = useMemo(() => staff.map((member) => ({ id: member.id, branch_id: member.branch_id })), [staff]);

    // FE-08: without the day's transfers it is unknown who works in this branch, so no master is offered.
    const staffByBranch = useMemo(() => transfersError ? [] : staff.filter(member => {
        const context = resolveScheduleContext({
            staffId: member.id, dayStr: date, selectedBranchId: branchId,
            temporaryTransfers, staff: staffForSchedule,
        });
        return (context.isTemporaryTransfer ? context.targetBranchId : context.homeBranchId) === branchId;
    }), [staff, date, branchId, temporaryTransfers, staffForSchedule, transfersError]);

    // The chosen master stays when the day changes, unless that day he works in another branch.
    const staffId = transfersLoading || staffByBranch.some((member) => member.id === pickedStaffId) ? pickedStaffId : '';

    const scheduleContext = useMemo(
        () =>
            branchId && date
                ? resolveScheduleContext({
                      staffId: staffId || '',
                      dayStr: date,
                      selectedBranchId: branchId,
                      temporaryTransfers,
                      staff: staffForSchedule,
                  })
                : null,
        [branchId, date, staffId, temporaryTransfers, staffForSchedule],
    );

    const servicesByBranch = useMemo(() => {
        // FE-08: fail closed. Without the service-staff map every branch service would be offered.
        if (serviceStaffError || !branchId || !date || !staffId || !scheduleContext) return [];
        return filterServicesForStaff({
            services,
            targetBranchId: scheduleContext.targetBranchId,
            staffId,
            serviceToStaffMap,
            isTemporaryTransfer: scheduleContext.isTemporaryTransfer,
        });
    }, [services, branchId, staffId, date, scheduleContext, serviceToStaffMap, serviceStaffError]);
    // A service the master does not do there is not a choice; it is back with a master who does it.
    const serviceId = servicesByBranch.some((service) => service.id === pickedServiceId) ? pickedServiceId : '';

    const slotsApi = useQuickDeskSlots({
        bizId,
        branchId,
        staffId,
        serviceId,
        date,
        scheduleContext: transfersLoading ? null : scheduleContext,
    });
    // Until the day's transfers are known the times are not asked for: they are still loading, not missing.
    const slotsLoading = slotsApi.slotsLoading || Boolean(transfersLoading && staffId && serviceId);

    /** Another branch starts the form over; another day or master only asks for the free times again. */
    const changeBranch = (value: string) => {
        setBranchId(value);
        setDate(todayStringInTz(timezone));
        setPickedStaffId('');
        setPickedServiceId('');
    };

    const client = useQuickDeskClient(bizId);

    const quickBooking = useQuickBooking({
        getParams: () => {
            const svc = servicesByBranch.find((service) => service.id === serviceId);
            if (!svc) {
                return { ok: false, error: t('bookings.desk.errors.selectService', 'Выбери услугу') };
            }
            if (!slotsApi.slotStartISO) {
                return {
                    ok: false,
                    error: t('bookings.desk.errors.noSlots', 'Свободного времени нет'),
                };
            }
            if (!staffId) {
                return { ok: false, error: t('bookings.desk.errors.selectMaster', 'Выбери мастера') };
            }

            const createCtx =
                branchId && date
                    ? resolveScheduleContext({
                          staffId,
                          dayStr: date,
                          selectedBranchId: branchId,
                          temporaryTransfers,
                          staff: staffForSchedule,
                      })
                    : null;

            const targetBranchId = createCtx?.targetBranchId ?? branchId;
            if (createCtx?.isTemporaryTransfer) {
                logDebug('QuickDesk', 'Creating booking with temporary branch', {
                    staffId,
                    date,
                    targetBranchId,
                    selectedBranch: branchId,
                });
            }

            const clientResult = client.getClientPayload(t);
            if (!clientResult.ok) {
                return { ok: false, error: clientResult.error };
            }

            const { clientId, clientName, clientPhone } = clientResult.payload;
            return {
                ok: true,
                payload: {
                    bizId,
                    branchId: targetBranchId,
                    serviceId,
                    staffId,
                    startAtISO: slotsApi.slotStartISO,
                    minutes: svc.duration_min,
                    clientId,
                    clientName,
                    clientPhone,
                    t,
                },
            };
        },
        onSuccess: (bookingId) => {
            const created = t('bookings.desk.created', 'Создана запись');
            toast.showSuccess(`${created} #${bookingId.slice(0, 8)}`);
            setPickedServiceId('');
            setPickedStaffId('');
            slotsApi.clearSlots();
            client.reset();
        },
        showError: (message) => toast.showError(message),
    });

    const canCreate = branchId && serviceId && staffId && client.canSubmitClient &&
        staffByBranch.some(member => member.id === staffId) && !slotsLoading &&
        slotsApi.slots.some(slot => slot.start_at === slotsApi.slotStartISO && slot.staff_id === staffId);
    const today = todayStringInTz(timezone);
    const tomorrow = formatDateInTz(addDays(new Date(), 1), timezone);

    return (
        <section className="rounded-[28px] border border-[var(--border-default)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-md)] sm:p-5 lg:p-6">
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
            <div className="grid gap-4 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] xl:grid-rows-[auto_1fr] xl:gap-x-6">
                <div>
                    <QuickDeskBookingFields branches={branches} staff={staffByBranch} services={servicesByBranch}
                        branchHasServices={services.some((service) => service.branch_id === branchId)}
                        noMasterServicesHint={t('bookings.desk.noMasterServicesHint')}
                        branchId={branchId} date={date} staffId={staffId} serviceId={serviceId}
                        slotStartISO={slotsApi.slotStartISO} today={today} tomorrow={tomorrow}
                        timezone={timezone} slots={slotsApi.slots} slotsLoading={slotsLoading}
                        disabled={quickBooking.creating} setBranchId={changeBranch} setDate={setDate}
                        setStaffId={setPickedStaffId} setServiceId={setPickedServiceId} setSlotStartISO={slotsApi.setSlotStartISO}
                        slotsError={slotsApi.slotsError} onRetrySlots={slotsApi.retrySlots}
                        staffError={!!transfersError} onRetryStaff={retryTransfers}
                        servicesError={serviceStaffError} onRetryServices={retryServiceStaff} />
                </div>

                <div className="space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
                    <QuickDeskClientSection
                        clientMode={client.clientMode}
                        setClientMode={client.setClientMode}
                        searchQ={client.searchQ}
                        setSearchQ={client.setSearchQ}
                        foundUsers={client.foundUsers}
                        selectedClientId={client.selectedClientId}
                        setSelectedClientId={client.setSelectedClientId}
                        newClientName={client.newClientName}
                        setNewClientName={client.setNewClientName}
                        newClientPhone={client.newClientPhone}
                        setNewClientPhone={client.setNewClientPhone}
                        searchLoading={client.searchLoading}
                        searchErr={client.searchErr}
                        t={t}
                    />
                </div>

                <div>
                    <div className="rounded-[24px] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <p className="type-label text-[var(--text-secondary)]">
                                    {t('bookings.desk.primaryAction', 'Основное действие')}
                                </p>
                                <p className="type-body mt-1 text-[var(--text-muted)]">
                                    {t(
                                        'bookings.desk.primaryActionDesc',
                                        'Выберите параметры визита и клиента, затем создайте запись.',
                                    )}
                                </p>
                            </div>
                            <Button
                                type="button"
                                className="shrink-0 whitespace-nowrap"
                                onClick={quickBooking.create}
                                disabled={!canCreate || quickBooking.creating}
                                isLoading={quickBooking.creating}
                            >
                                {quickBooking.creating ? t('bookings.desk.creating', 'Создание...') : t('bookings.desk.create', 'Создать запись')}
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
