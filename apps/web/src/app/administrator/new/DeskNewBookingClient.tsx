'use client';

import { isPhoneIncomplete, phoneToSend } from '@shared-client/phoneInput';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { DeskHeader } from '@/app/administrator/DeskHeader';
import { QuickDeskBookingFields } from '@/app/dashboard/bookings/components/QuickDeskBookingFields';
import { useQuickDeskSlots } from '@/app/dashboard/bookings/components/useQuickDeskSlots';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import type { AdministratorBranch } from '@/lib/administrator/access';
import type { DeskOptions } from '@/lib/administrator/desk';
import { shiftDay } from '@/lib/administrator/deskDay';
import { createInternalBooking } from '@/lib/bookingDashboardService';

/**
 * «Новая запись» of the administrator: the owner's quick desk without its client search. The client is written down by name and
 * phone: choosing an account needs the client list, which is closed here. POST /api/bookings/internal checks the branch in SQL.
 */
export function DeskNewBookingClient({ branches, branch, today, day, options }: {
    branches: AdministratorBranch[]; branch: AdministratorBranch; today: string; day: string; options: DeskOptions;
}) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [date, setDate] = useState(day);
    const [staffId, setStaffId] = useState('');
    const [serviceId, setServiceId] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const context = useMemo(() => ({ isTemporaryTransfer: false, targetBranchId: branch.id }), [branch.id]);
    const { slots, slotStartISO, setSlotStartISO, slotsLoading, slotsError, retrySlots } = useQuickDeskSlots({
        bizId: branch.bizId, branchId: branch.id, staffId, serviceId, date, scheduleContext: context,
    });
    const member = options.staff.find(({ id }) => id === staffId);
    const services = options.services.filter(({ id }) => member?.service_ids.includes(id));

    async function submit() {
        const service = services.find(({ id }) => id === serviceId);
        if (!service || !slotStartISO) return setError(t('administrator.new.needSlot'));
        if (isPhoneIncomplete(phone)) return setError(t('phoneField.invalid'));
        const clientPhone = phoneToSend(phone) || null;
        if (!name.trim() && !clientPhone) return setError(t('administrator.new.needClient'));
        setCreating(true);
        setError(null);
        try {
            const id = await createInternalBooking({
                t, bizId: branch.bizId, branchId: branch.id, serviceId, staffId, startAtISO: slotStartISO, minutes: service.duration_min,
                clientId: null, clientName: name.trim() || null, clientPhone,
            });
            router.push(`/administrator/booking/${id}`);
        } catch (failure) {
            setError(failure instanceof Error && failure.message ? failure.message : t('administrator.failed'));
            setCreating(false);
        }
    }

    return (
        <>
            <DeskHeader tab="new" branches={branches} branchId={branch.id} day={date} />
            <div className="max-w-xl space-y-4">
                <QuickDeskBookingFields
                    branches={[{ id: branch.id, name: branch.name }]}
                    staff={options.staff.map((item) => ({ id: item.id, full_name: item.name }))}
                    services={services}
                    branchId={branch.id}
                    date={date}
                    staffId={staffId}
                    serviceId={serviceId}
                    slotStartISO={slotStartISO}
                    today={today}
                    tomorrow={shiftDay(today, 1)}
                    timezone={branch.timeZone}
                    locale={locale}
                    slots={slots}
                    slotsLoading={slotsLoading}
                    slotsError={slotsError}
                    onRetrySlots={retrySlots}
                    disabled={creating}
                    // The branch is chosen above, for the whole cabinet.
                    setBranchId={() => undefined}
                    setDate={setDate}
                    setStaffId={(value) => { setStaffId(value); setServiceId(''); }}
                    setServiceId={setServiceId}
                    setSlotStartISO={setSlotStartISO}
                    t={t}
                />
                <p className="text-sm text-[var(--text-secondary)]">{t('administrator.new.one')}</p>
                <Input label={t('administrator.new.client')} value={name} maxLength={100} disabled={creating} onChange={(event) => setName(event.target.value)} />
                <PhoneField label={t('administrator.phone')} autoComplete="off" value={phone} disabled={creating} onChange={setPhone} />
                {error ? <AlertBanner variant="danger" message={error} /> : null}
                <Button type="button" size="lg" fullWidth isLoading={creating} onClick={() => void submit()}>{t('administrator.new.submit')}</Button>
            </div>
        </>
    );
}
