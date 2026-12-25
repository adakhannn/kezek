'use client';

import { formatInTimeZone } from 'date-fns-tz';

import { DeskEmptyDay } from './DeskEmptyDay';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { durationLabel, priceLabel } from '@/app/b/[slug]/flow/bookingFormat';
import { freeCountText } from '@/app/b/[slug]/flow/timeStepModel';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import type { DashboardSlot } from '@/lib/bookingDashboardService';

type Props = {
    branches: { id: string; name: string }[];
    staff: { id: string; full_name: string }[];
    /** The price is said where the reader may know it: the administrator's lists come without prices. */
    services: {
        id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number;
        price_from?: number | null; price_to?: number | null;
    }[];
    /** The branch has services: with none in `services` it is the chosen master who does not have any ticked. */
    branchHasServices: boolean;
    /** What the reader can do about it: only the owner opens the master's page. */
    noMasterServicesHint?: string;
    branchId: string; date: string; staffId: string; serviceId: string; slotStartISO: string;
    today: string; tomorrow: string; timezone: string;
    slots: DashboardSlot[]; slotsLoading: boolean; disabled: boolean;
    /** FE-08: failed loads are errors with a retry, never "no masters", "no services" or "no free slots". */
    slotsError?: boolean; onRetrySlots?: () => void;
    staffError?: boolean; onRetryStaff?: () => void;
    servicesError?: boolean; onRetryServices?: () => void;
    setBranchId: (value: string) => void; setDate: (value: string) => void;
    setStaffId: (value: string) => void; setServiceId: (value: string) => void;
    setSlotStartISO: (value: string) => void;
    /** False: the page does not know its branch (the laptop of the reception), so an empty day has no reason and no nearest day. */
    dayHints?: boolean;
};

/** Selection surface only: scheduling and booking commands stay in existing hooks/domain. */
export function QuickDeskBookingFields(props: Props) {
    const { branches, staff, services, branchId, date, staffId, serviceId, slotStartISO,
        today, tomorrow, timezone, slots, slotsLoading, disabled,
        slotsError = false, staffError = false, servicesError = false, dayHints = true } = props;
    const { t, locale } = useLanguage();
    const ready = !!(branchId && date && staffId && serviceId);
    const noServices = Boolean(staffId) && !services.length && !servicesError;
    return (
        <div className="space-y-4 rounded-[24px] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
            <Select label={t('bookings.desk.branch', 'Филиал')} value={branchId}
                onChange={event => props.setBranchId(event.target.value)} disabled={disabled}>
                <option value="">{t('bookings.desk.selectBranch', 'Выбери филиал')}</option>
                {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </Select>
            <Input type="date" label={t('bookings.desk.date', 'Дата')} min={today} value={date}
                onChange={event => props.setDate(event.target.value)} disabled={disabled} />
            <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => props.setDate(today)}>
                    {t('bookings.desk.today', 'Сегодня')}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => props.setDate(tomorrow)}>
                    {t('bookings.desk.tomorrow', 'Завтра')}
                </Button>
            </div>
            <Select label={t('bookings.desk.master', 'Мастер')} value={staffId}
                onChange={event => props.setStaffId(event.target.value)} disabled={disabled || !branchId || staffError}>
                <option value="">{t(branchId && !staff.length && !staffError ? 'bookings.desk.noMasters' : 'bookings.desk.selectMaster', 'Выбери мастера')}</option>
                {staff.map(member => <option key={member.id} value={member.id}>{member.full_name}</option>)}
            </Select>
            {staffError ? (
                <LoadFailedNotice title={t('bookings.desk.transfersLoadError', 'Не удалось загрузить переводы мастеров между филиалами')}
                    onRetry={props.onRetryStaff} />
            ) : null}
            <Select label={t('bookings.desk.service', 'Услуга')} value={serviceId}
                helperText={noServices && props.branchHasServices ? props.noMasterServicesHint : undefined}
                onChange={event => props.setServiceId(event.target.value)} disabled={disabled || !staffId || servicesError}>
                <option value="">{t(!noServices ? 'bookings.desk.selectService' : props.branchHasServices ? 'bookings.desk.noMasterServices' : 'bookings.desk.noServices')}</option>
                {services.map(service => <option key={service.id} value={service.id}>
                    {[
                        (locale === 'ky' ? service.name_ky : locale === 'en' ? service.name_en : service.name_ru) || service.name_ru,
                        durationLabel(service.duration_min, t),
                        priceLabel(service.price_from, service.price_to, t),
                    ].filter(Boolean).join(' · ')}
                </option>)}
            </Select>
            {servicesError ? (
                <LoadFailedNotice title={t('bookings.desk.servicesLoadError', 'Не удалось загрузить услуги мастеров')}
                    onRetry={props.onRetryServices} />
            ) : null}
            <Select label={t('bookings.desk.time', 'Время')} value={slotStartISO}
                onChange={event => props.setSlotStartISO(event.target.value)}
                disabled={disabled || !ready || slotsLoading || !slots.length}>
                <option value="">{t('bookings.desk.time', 'Время')}</option>
                {slots.map(slot => <option key={slot.start_at} value={slot.start_at}>
                    {formatInTimeZone(slot.start_at, timezone, 'HH:mm')}–{formatInTimeZone(slot.end_at, timezone, 'HH:mm')}
                </option>)}
            </Select>
            {ready && !slotsLoading && slotsError ? (
                <LoadFailedNotice title={t('bookings.desk.slotsLoadError', 'Не удалось загрузить свободное время')}
                    onRetry={props.onRetrySlots} />
            ) : ready && !slotsLoading && !slots.length && dayHints ? (
                <DeskEmptyDay branchId={branchId} serviceId={serviceId} staffId={staffId} day={date} today={today} onDay={props.setDate} />
            ) : (
                <p role="status" className="type-caption text-[var(--text-muted)]">
                    {!ready ? t('bookings.desk.selectParamsFirst')
                        : slotsLoading ? t('bookings.desk.loadingSlots')
                            : slots.length ? freeCountText(slots.length, locale, t) : t('bookings.desk.noSlots')}
                </p>
            )}
        </div>
    );
}
