import { DEFAULT_PERCENT_MASTER } from '@core-domain/finance';
import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { isEmail } from '@shared-client/validation';

import type { MobileI18nKey } from '../../i18n';
import type { StaffUpdateBody } from './api';
import type { StaffCard, StaffDetailPayload } from './types';

/** The website's StaffForm fields; numbers are kept as typed text until saving. */
export type StaffFormState = {
    id: string;
    full_name: string;
    email: string;
    phone: string;
    branch_id: string;
    is_active: boolean;
    /** The master's share; the business gets the rest of 100. */
    percent_master: string;
    hourly_rate: string;
    /** «Принимает живую очередь»: there only while the queue is on in the business. */
    walk_in_enabled?: boolean;
};

export function staffFormFromCard(staff: StaffCard, walkIn?: StaffDetailPayload['walkIn']): StaffFormState {
    return {
        id: staff.id,
        full_name: staff.full_name,
        email: staff.email ?? '',
        phone: staff.phone ?? '',
        branch_id: staff.branch_id,
        is_active: staff.is_active,
        percent_master: String(Number(staff.percent_master ?? DEFAULT_PERCENT_MASTER)),
        hourly_rate: staff.hourly_rate !== null && staff.hourly_rate !== undefined ? String(staff.hourly_rate) : '',
        ...(walkIn ? { walk_in_enabled: walkIn.accepts } : {}),
    };
}

/** What is typed for a share, as a number from 0 to 100; null: something else. */
export function readShare(typed: string): number | null {
    const share = Number(typed.trim().replace(',', '.'));
    return typed.trim() !== '' && share >= 0 && share <= 100 ? Math.round(share * 100) / 100 : null;
}

/** What the business keeps of 100. */
export const restOf = (share: number) => Math.round((100 - share) * 100) / 100;

export type StaffFormProblems = Partial<Record<'name' | 'email' | 'phone' | 'share' | 'rate', MobileI18nKey>>;
export type StaffFormResult = { ok: true; body: StaffUpdateBody } | { ok: false; problems: StaffFormProblems };

/**
 * The website's StaffForm checks and the body it posts to /api/staff/[id]/update. An empty email or phone is sent as null; an empty rate
 * means "a share of the revenue only". A saved phone (`savedPhone`) that was not touched is not checked.
 */
export function validateStaffForm(form: StaffFormState, savedPhone = ''): StaffFormResult {
    const share = readShare(form.percent_master);
    const rate = form.hourly_rate.trim() === '' ? null : Number(form.hourly_rate.trim().replace(',', '.'));
    const problems: StaffFormProblems = {};
    if (!form.full_name.trim()) problems.name = 'manageStaff.staff.form.errors.nameRequired';
    if (form.email.trim() && !isEmail(form.email.trim())) problems.email = 'manageStaff.staff.form.errors.emailInvalid';
    if (form.phone !== savedPhone && isPhoneIncomplete(form.phone)) problems.phone = 'ui.phone.invalid';
    if (share === null) problems.share = 'manageStaff.staff.form.errors.percentMasterInvalid';
    if (rate !== null && !(rate > 0)) problems.rate = 'manageStaff.staff.form.errors.hourlyRateInvalid';
    if (share === null || Object.keys(problems).length > 0) return { ok: false, problems };
    return {
        ok: true,
        body: {
            id: form.id,
            full_name: form.full_name.trim(),
            email: form.email.trim() || null,
            phone: form.phone.trim() || null,
            branch_id: form.branch_id,
            is_active: form.is_active,
            percent_master: share,
            percent_salon: restOf(share),
            hourly_rate: rate,
            ...(form.walk_in_enabled === undefined ? {} : { walk_in_enabled: form.walk_in_enabled }),
        },
    };
}
