'use client';

import { isPhoneIncomplete, phoneToSend } from '@shared-client/phoneInput';
import { useCallback, useMemo, useState } from 'react';

import { deskGet, deskPost, isUnknown, requestIds } from './deskApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { QuickDeskBookingFields } from '@/app/dashboard/bookings/components/QuickDeskBookingFields';
import { useQuickDeskSlots } from '@/app/dashboard/bookings/components/useQuickDeskSlots';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import type { DeskOptions } from '@/lib/administrator/desk';
import { shiftDay } from '@/lib/administrator/deskDay';
import type { DashboardSlot } from '@/lib/bookingDashboardService';
import type { DeskReady } from '@/lib/reception/screenTypes';

/** «Новая запись» at the desk: one service, a master, a free time, a name or a phone. Nothing typed is kept by the browser. */
export function OpenNewBooking({ request, desk, options, day, onBooked }: { request: typeof fetch; desk: DeskReady; options: DeskOptions; day: string; onBooked: (id: string) => void }) {
    const { t } = useLanguage();
    const [date, setDate] = useState(day);
    const [staffId, setStaffId] = useState('');
    const [serviceId, setServiceId] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [requestId] = useState(requestIds);
    // The free times of the tablet's branch only: the server has already left out the others.
    const loadSlots = useCallback(async (asked: { serviceId: string; staffId: string; day: string }) => {
        const answer = await deskGet<{ slots: DashboardSlot[] }>(request, `/slots?${new URLSearchParams({ day: asked.day, service_id: asked.serviceId, staff_id: asked.staffId })}`);
        if (!answer.ok) throw new Error(answer.code ?? 'desk_slots');
        return answer.data.slots.map((slot) => ({ ...slot, branch_id: 'laptop' }));
    }, [request]);
    const { slots, slotStartISO, setSlotStartISO, slotsLoading, slotsError, retrySlots } = useQuickDeskSlots({
        bizId: 'laptop', branchId: 'laptop', staffId, serviceId, date, loadSlots,
        scheduleContext: useMemo(() => ({ isTemporaryTransfer: false, targetBranchId: 'laptop' }), []),
    });
    const services = options.services.filter(({ id }) => options.staff.find((member) => member.id === staffId)?.service_ids.includes(id));

    async function submit() {
        if (!staffId || !serviceId || !slotStartISO) return setError(t('administrator.new.needSlot'));
        if (isPhoneIncomplete(phone)) return setError(t('phoneField.invalid'));
        const form = { service_id: serviceId, staff_id: staffId, start_at: slotStartISO, client_name: name.trim() || null, client_phone: phoneToSend(phone) || null };
        if (!form.client_name && !form.client_phone) return setError(t('administrator.new.needClient'));
        setBusy(true);
        setError(null);
        const answer = await deskPost<{ booking_id: string }>(request, '/bookings', form, { 'Idempotency-Key': requestId(form) });
        setBusy(false);
        if (answer.ok) return onBooked(answer.data.booking_id);
        // The same form keeps its number, so pressing again finds the booking that was made instead of making a second one.
        setError(isUnknown(answer) ? t('reception.notSent') : answer.message ?? t('administrator.failed'));
        if (answer.code === 'booking_slot_unavailable') retrySlots();
    }

    return (
        <div className="max-w-[40rem] space-y-4" data-testid="reception-new">
            <QuickDeskBookingFields
                branches={[{ id: 'laptop', name: desk.branch_name }]}
                staff={options.staff.map((item) => ({ id: item.id, full_name: item.name }))}
                services={services}
                branchHasServices={options.services.length > 0}
                branchId="laptop"
                date={date}
                staffId={staffId}
                serviceId={serviceId}
                slotStartISO={slotStartISO}
                today={desk.today}
                tomorrow={shiftDay(desk.today, 1)}
                timezone={desk.time_zone}
                slots={slots}
                slotsLoading={slotsLoading}
                slotsError={slotsError}
                onRetrySlots={retrySlots}
                disabled={busy}
                // The branch is the tablet's.
                setBranchId={() => undefined}
                setDate={setDate}
                setStaffId={(value) => { setStaffId(value); setServiceId(''); }}
                setServiceId={setServiceId}
                setSlotStartISO={setSlotStartISO}
                dayHints={false}
            />
            <p className="text-sm text-[var(--text-secondary)]">{t('administrator.new.one')}</p>
            <Input label={t('administrator.new.client')} autoComplete="off" value={name} maxLength={100} disabled={busy} onChange={(event) => setName(event.target.value)} />
            <PhoneField label={t('administrator.phone')} autoComplete="off" value={phone} disabled={busy} onChange={setPhone} />
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            <Button type="button" size="lg" fullWidth isLoading={busy} onClick={() => void submit()}>{t('administrator.new.submit')}</Button>
        </div>
    );
}
