import { createTranslate } from '../../../i18n/translate';
import { isReadableServerMessage, staffErrorMessage } from '../../../screens/manageStaff/errors';
import {
    branchFit,
    branchHoursOn,
    canEndTimeOffEarly,
    draftDays,
    emptyWeek,
    hasWorkingDays,
    lostWorkDays,
    sameDays,
    startingHours,
    validPublishSchedule,
    validScheduleDay,
    validTimeOff,
    weekFromBranchHours,
} from '../../../screens/manageStaff/explicitSchedule';
import {
    formatShare,
    guaranteeLine,
    parseShiftHours,
    shiftCalculations,
    shiftEmployeeAmount,
    shiftItemFromDraft,
    shiftStatsDate,
    statsDateParam,
    statsSummary,
    wireShiftItems,
} from '../../../screens/manageStaff/financeView';
import { nextAutoClientName } from '../../../screens/manageStaff/ManageStaffFinanceScreen';
import { canSubmitSlotClient, internalBookingInput, slotClientPayload, uniqueSlots } from '../../../screens/manageStaff/slots';
import { readShare, restOf, staffFormFromCard, validateStaffForm } from '../../../screens/manageStaff/staffForm';
import type { StaffFinanceStatsPayload, StaffFinanceStatsShift } from '../../../screens/manageStaff/types';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn(), auth: { getSession: jest.fn() } } }));

const STAFF = {
    id: 'staff-1', full_name: 'Азамат Касымов', email: null, phone: '+996555123456', branch_id: 'branch-1',
    is_active: true, percent_master: 60, percent_salon: 40, hourly_rate: null,
};

describe('staff form (StaffForm of /dashboard/staff/[id])', () => {
    test('a valid card posts the website body: empty contacts as null, shares as numbers', () => {
        const result = validateStaffForm(staffFormFromCard(STAFF));
        expect(result).toEqual({ ok: true, body: {
            id: 'staff-1', full_name: 'Азамат Касымов', email: null, phone: '+996555123456', branch_id: 'branch-1',
            is_active: true, percent_master: 60, percent_salon: 40, hourly_rate: null,
        } });
    });

    test('«Принимает живую очередь» is there and sent only while the queue is on in the business', () => {
        expect(validateStaffForm(staffFormFromCard(STAFF, { accepts: false }))).toMatchObject({ ok: true, body: { walk_in_enabled: false } });
        for (const off of [null, undefined]) {
            const form = staffFormFromCard(STAFF, off);
            expect(form).not.toHaveProperty('walk_in_enabled');
            const result = validateStaffForm(form);
            expect(result.ok && 'walk_in_enabled' in result.body).toBe(false);
        }
    });

    test('one share is typed; the business gets the rest of 100', () => {
        const form = staffFormFromCard(STAFF);
        expect(validateStaffForm({ ...form, percent_master: '66,7' })).toMatchObject({ ok: true, body: { percent_master: 66.7, percent_salon: 33.3 } });
        expect([readShare('0'), readShare(' 62.5 '), readShare('100')]).toEqual([0, 62.5, 100]);
        expect([readShare(''), readShare('много'), readShare('-1'), readShare('101')]).toEqual([null, null, null, null]);
        expect(restOf(66.7)).toBe(33.3);
    });

    test('every wrong field says what is wrong with it, all at once', () => {
        const form = staffFormFromCard(STAFF);
        expect(validateStaffForm({ ...form, full_name: ' ', email: 'not-mail', phone: '0555', percent_master: '120', hourly_rate: '-5' })).toEqual({
            ok: false,
            problems: {
                name: 'manageStaff.staff.form.errors.nameRequired',
                email: 'manageStaff.staff.form.errors.emailInvalid',
                phone: 'ui.phone.invalid',
                share: 'manageStaff.staff.form.errors.percentMasterInvalid',
                rate: 'manageStaff.staff.form.errors.hourlyRateInvalid',
            },
        });
        // a phone saved before the rule does not block the rest of the card
        expect(validateStaffForm({ ...form, phone: '0555' }, '0555')).toMatchObject({ ok: true, body: { phone: '0555' } });
    });

    test('an empty rate means a share of the revenue only; zero is asked about', () => {
        const form = staffFormFromCard(STAFF);
        expect(validateStaffForm({ ...form, hourly_rate: ' ' })).toMatchObject({ ok: true, body: { hourly_rate: null } });
        expect(validateStaffForm({ ...form, hourly_rate: '150,5' })).toMatchObject({ ok: true, body: { hourly_rate: 150.5 } });
        expect(validateStaffForm({ ...form, hourly_rate: '0' })).toEqual({ ok: false, problems: { rate: 'manageStaff.staff.form.errors.hourlyRateInvalid' } });
    });
});

describe('the published schedule and absences', () => {
    const branchId = '11111111-1111-4111-8111-111111111111';

    test('a publication is checked like validatePublishSchedule', () => {
        const days = emptyWeek();
        days['1'] = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [{ start: '13:00', end: '14:00' }] };
        expect(validPublishSchedule({ kind: 'week', from: '2030-01-07', branchId, expectedRevision: 3, days })).toBe(true);
        expect(validPublishSchedule({ kind: 'week', from: '2030-02-30', branchId, expectedRevision: 3, days })).toBe(false);
        expect(validPublishSchedule({ kind: 'day', from: '2030-01-07', branchId, expectedRevision: 3, days })).toBe(false);
        // A shift cycle (step 7): days '1'..cycleLength, 2 to 28, for the regular schedule only.
        const cycle = { '1': days['1'], '2': days['1'], '3': days['2'], '4': days['2'] };
        expect(validPublishSchedule({ kind: 'week', from: '2030-01-07', branchId, expectedRevision: 3, days: cycle, cycleLength: 4 })).toBe(true);
        expect(validPublishSchedule({ kind: 'week', from: '2030-01-07', branchId, expectedRevision: 3, days: cycle, cycleLength: 5 })).toBe(false);
        expect(validPublishSchedule({ kind: 'week', from: '2030-01-07', branchId, expectedRevision: 3, days, cycleLength: 29 })).toBe(false);
        expect(validPublishSchedule({ kind: 'day', from: '2030-01-07', branchId, expectedRevision: 3, days: { day: days['1'] }, cycleLength: 2 })).toBe(false);
        expect(validScheduleDay({ intervals: [{ start: '09:00', end: '12:00' }], breaks: [{ start: '12:30', end: '13:00' }] })).toBe(false);
        expect(validScheduleDay({ intervals: [{ start: '14:00', end: '18:00' }, { start: '09:00', end: '12:00' }], breaks: [] })).toBe(false);
    });

    test('a draft is taken only when it holds every day; breaks of a day are cleaned for saving', () => {
        const work = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] };
        expect(draftDays({ days: { '6': work } }, 'week')).toBeNull();
        expect(draftDays({ days: null }, 'week')).toBeNull();
        expect(draftDays({ days: { ...emptyWeek(), '6': work } }, 'week')?.['6']).toEqual(work);
        // The branch's lunch comes next to the master's own one.
        const day = { intervals: [{ start: '10:00', end: '15:00' }], breaks: [{ start: '13:00', end: '14:00' }, { start: '13:00', end: '14:00' }, { start: '16:00', end: '17:00' }] };
        expect(draftDays({ days: { day } }, 'day')?.day.breaks).toEqual([{ start: '13:00', end: '14:00' }]);
    });

    test('the working days a save takes away are named', () => {
        const work = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] };
        const current = { ...emptyWeek(), '1': work, '2': work };
        expect(lostWorkDays(current, { ...emptyWeek(), '2': work, '6': work })).toEqual(['1']);
        expect(hasWorkingDays(emptyWeek())).toBe(false);
        expect(sameDays(current, { ...emptyWeek(), '1': work, '2': work })).toBe(true);
    });

    test('a day fits the branch when every working range lies inside one opening range', () => {
        const rows = [{ day_of_week: 0, intervals: [{ start: '10:00', end: '14:00' }, { start: '15:00', end: '20:00' }] }, { day_of_week: 1, intervals: null }];
        const works = (...ranges: [string, string][]) => ({ intervals: ranges.map(([start, end]) => ({ start, end })), breaks: [] });
        expect(branchHoursOn(rows, 7)).toHaveLength(2);
        expect(branchHoursOn(rows, 1)).toEqual([]);
        expect(branchHoursOn(rows, 2)).toEqual([]);
        const open = branchHoursOn(rows, 7);
        expect(branchFit(open, works(['10:00', '14:00'], ['16:00', '20:00']))).toBe('ok');
        expect(branchFit(open, works(['10:00', '20:00']))).toBe('outside');
        expect(branchFit([], works(['10:00', '12:00']))).toBe('closed');
        // A day off, and times that are not filled in yet, are no problem of the branch.
        expect(branchFit([], works())).toBe('ok');
        expect(branchFit(open, works(['', '']))).toBe('ok');
    });

    test('a new working day starts from the first filled one, else from the branch, else empty', () => {
        const work = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [{ start: '13:00', end: '14:00' }] };
        const halfway = { intervals: [{ start: '09:00', end: '' }], breaks: [] };
        const off = { intervals: [], breaks: [] };
        const started = startingHours([off, halfway, work]);
        expect(started).toEqual(work);
        expect(started.intervals[0]).not.toBe(work.intervals[0]);
        expect(startingHours([off, halfway], [{ start: '10:00', end: '20:00' }])).toEqual({ intervals: [{ start: '10:00', end: '20:00' }], breaks: [] });
        expect(startingHours([off], [])).toEqual({ intervals: [{ start: '', end: '' }], breaks: [] });
    });

    test('branch hours fill the week with Sunday as day 7', () => {
        const week = weekFromBranchHours([{ day_of_week: 0, intervals: [{ start: '10:00', end: '16:00' }] }]);
        expect(week['7']).toEqual({ intervals: [{ start: '10:00', end: '16:00' }], breaks: [] });
        expect(week['1']).toEqual({ intervals: [], breaks: [] });
    });

    test('an absence starts today or later, ends on or after it, lasts at most a year', () => {
        expect(validTimeOff('2030-01-07', '2030-01-07', '2030-01-07')).toBe(true);
        expect(validTimeOff('2030-01-06', '2030-01-07', '2030-01-07')).toBe(false);
        expect(validTimeOff('2030-01-08', '2030-01-07', '2030-01-07')).toBe(false);
        expect(validTimeOff('2030-01-07', '2031-01-08', '2030-01-07')).toBe(false);
    });

    test('«Выйти раньше» is for an absence that began before today and is not over, as on the site', () => {
        const sick = { id: 'a', date_from: '2030-01-03', date_to: '2030-01-10', reason: null, created_at: null, cancelled_at: null };
        expect(canEndTimeOffEarly(sick, '2030-01-07')).toBe(true);
        expect(canEndTimeOffEarly(sick, '2030-01-03')).toBe(false);
        expect(canEndTimeOffEarly(sick, '2030-01-11')).toBe(false);
        expect(canEndTimeOffEarly({ ...sick, cancelled_at: 'x' }, '2030-01-07')).toBe(false);
        expect(canEndTimeOffEarly({ ...sick, kind: 'day_off' }, '2030-01-07')).toBe(false);
    });
});

describe('finance display (same ledger and domain as the website)', () => {
    const items = [
        { id: 'i1', clientName: 'A', serviceName: 'Стрижка', serviceAmount: 1000, consumablesAmount: 100, bookingId: null },
        { id: 'i2', clientName: 'B', serviceName: 'Бритьё', serviceAmount: 501, consumablesAmount: 0, bookingId: 'bk' },
    ];
    const shift = {
        id: 's', ledger_revision: 4, shift_date: '2030-01-07', opened_at: null, closed_at: null, status: 'closed' as const,
        total_amount: 1501, consumables_amount: 100, master_share: 900.6, salon_share: 700.4, percent_master: 60, percent_salon: 40,
        hours_worked: 8, hourly_rate: 100, guaranteed_amount: 800,
    };

    test('a closed shift shows the stored shares and total', () => {
        expect(shiftCalculations(items, shift, false, 60, 40, null)).toEqual({
            sharesKnown: true, totalAmount: 1501, totalConsumables: 100, masterShare: 900.6, salonShare: 700.4, displayTotalAmount: 1501,
            totalDiscount: 0, totalTips: 0, topupAmount: 0,
        });
        // Wave 2a: the stored top-up, tips and discounts of a closed shift, the salon share as stored (may be negative).
        expect(shiftCalculations(items, { ...shift, salon_share: -100, topup_amount: 300, tips_amount: 150, discount_amount: 50 }, false, 60, 40, null))
            .toMatchObject({ salonShare: -100, topupAmount: 300, totalTips: 150, totalDiscount: 50 });
    });

    test('an open shift takes the terms frozen at open and the percent of turnover + discount', () => {
        const open = { ...shift, status: 'open' as const, percent_master: 50, percent_salon: 50 };
        const lines = [{ clientName: 'A', serviceName: '', serviceAmount: 0, consumablesAmount: 0, discountAmount: 1000, tipAmount: 100 }];
        // Card terms say 60/40, the shift froze 50/50: 1000 x 50% = 500 to the master, the salon pays it (-500).
        expect(shiftCalculations(lines, open, true, 60, 40, null)).toMatchObject({ masterShare: 500, salonShare: -500, totalDiscount: 1000, totalTips: 100, topupAmount: 0 });
        expect(shiftCalculations(lines, open, true, 60, 40, 800)).toMatchObject({ masterShare: 800, topupAmount: 300 });
    });

    test('an open shift splits live, the rounding remainder and materials go to the business, the guarantee tops up', () => {
        const open = { ...shift, status: 'open' as const };
        expect(shiftCalculations(items, open, true, 60, 40, null)).toMatchObject({ masterShare: 901, salonShare: 700 });
        expect(shiftCalculations(items, open, true, 60, 40, 1200)).toMatchObject({ masterShare: 1200, salonShare: 401 });
        expect(guaranteeLine(open, true, 100, 8, 1200)).toBe(1200);
        // Neither the shift nor the card gives the percent: no invented 60/40 split (audit M17).
        expect(shiftCalculations(items, { ...open, percent_master: null as unknown as number, percent_salon: null as unknown as number }, true, null, undefined, 1200))
            .toMatchObject({ sharesKnown: false, masterShare: 0, salonShare: 0, topupAmount: 0, totalAmount: 1501 });
        expect(guaranteeLine(shift, false, null, null, null)).toBe(800);
        expect(guaranteeLine({ ...shift, hourly_rate: null }, false, null, null, null)).toBeNull();
    });

    test('period summary uses the API totals; turnover is services only, materials are on top', () => {
        const stats = {
            totalAmount: 10000, totalConsumables: 500, totalLateMinutes: 15, shifts: [
                { guaranteed_amount: 3000, master_share: 2500, base_master_share: 2500 },
                { guaranteed_amount: 0, master_share: 4000, topup_amount: 0 },
            ],
        } as unknown as StaffFinanceStatsPayload;
        expect(statsSummary(stats)).toEqual({
            turnover: 10000, topup: 500, guaranteeUsed: true,
            flags: { lateMinutes: 15, consumables: 500, guarantee: 500 },
        });
        expect(statsSummary({ ...stats, totalTopupAmount: 0 })).toMatchObject({ topup: 0, guaranteeUsed: false });
        expect(formatShare(2500, 10000)).toBe('25%');
        expect(formatShare(1250, 10000, 'ru')).toBe('12,5%');
        expect(formatShare(1, 0)).toBe('0%');
        // master_share is the stored final share: the hourly minimum is already in it, never re-picked here.
        expect(shiftEmployeeAmount({ guaranteed_amount: 3000, base_master_share: 2500, master_share: 3000 } as StaffFinanceStatsShift)).toBe(3000);
        expect(shiftEmployeeAmount({ guaranteed_amount: 3000, base_master_share: 3500, master_share: 3500 } as StaffFinanceStatsShift)).toBe(3500);
        expect(shiftEmployeeAmount({ guaranteed_amount: 0, master_share: 2500 } as StaffFinanceStatsShift)).toBe(2500);
    });

    test('stats dates per period and their steps', () => {
        expect(statsDateParam('day', '2030-03-15')).toBe('2030-03-15');
        expect(statsDateParam('month', '2030-03-15')).toBe('2030-03');
        expect(statsDateParam('year', '2030-03-15')).toBe('2030');
        expect(shiftStatsDate('day', '2030-03-01', -1)).toBe('2030-02-28');
        expect(shiftStatsDate('month', '2030-01-15', -1)).toBe('2029-12-01');
        expect(shiftStatsDate('year', '2030-03-15', 1)).toBe('2031-01-01');
    });

    test('hours correction is 0 to the day length', () => {
        expect(parseShiftHours('7,5', 12)).toEqual({ ok: true, hours: 7.5 });
        expect(parseShiftHours('13', 12)).toEqual({ ok: false });
        expect(parseShiftHours('', 12)).toEqual({ ok: false });
        expect(parseShiftHours('-1', 12)).toEqual({ ok: false });
    });

    test('client rows: amounts checked, walk-ins get the automatic name, service names deduplicated', () => {
        const draft = { paymentMethod: 'cash' as const, tipAmount: '' };
        expect(shiftItemFromDraft({ ...draft, clientName: '', serviceName: 'A + A + B', serviceAmount: '500', consumablesAmount: '', bookingId: null }, 'Клиент 2'))
            .toEqual({ ok: true, item: { clientName: 'Клиент 2', serviceName: 'A + B', serviceAmount: 500, consumablesAmount: 0, bookingId: null, paymentMethod: 'cash', tipAmount: 0 } });
        expect(shiftItemFromDraft({ ...draft, clientName: '', serviceName: '', serviceAmount: '-1', consumablesAmount: '', bookingId: null }, 'Клиент 1'))
            .toEqual({ ok: false, error: 'amount' });
        // Wave 2a: the tip and the payment method travel with the line; a package line leaves its method to the server.
        expect(shiftItemFromDraft({ ...draft, clientName: 'A', serviceName: '', serviceAmount: '500', consumablesAmount: '', bookingId: null, tipAmount: 'abc' }, 'Клиент 1'))
            .toEqual({ ok: false, error: 'amount' });
        expect(wireShiftItems([
            { clientName: 'A', serviceName: '', serviceAmount: 500, consumablesAmount: 0, paymentMethod: 'card', tipAmount: 100, discountAmount: 50 },
            { id: 'i2', clientName: 'B', serviceName: '', serviceAmount: 0, consumablesAmount: 0, bookingId: 'b1', paymentMethod: 'package', tipAmount: 0 },
        ])).toEqual([
            { clientName: 'A', serviceName: '', serviceAmount: 500, consumablesAmount: 0, bookingId: null, paymentMethod: 'card', tipAmount: 100 },
            { id: 'i2', clientName: 'B', serviceName: '', serviceAmount: 0, consumablesAmount: 0, bookingId: 'b1', tipAmount: 0 },
        ]);
        expect(nextAutoClientName([{ clientName: 'Клиент 1', serviceName: '', serviceAmount: 0, consumablesAmount: 0 }], 'Клиент', null)).toBe('Клиент 2');
        expect(wireShiftItems([{ ...items[0], createdAt: '2030-01-07T10:00:00Z' }])).toEqual([
            { id: 'i1', clientName: 'A', serviceName: 'Стрижка', serviceAmount: 1000, consumablesAmount: 100, bookingId: null },
        ]);
    });
});

describe('booking from free slots (FE-12)', () => {
    const base = { mode: 'none' as const, selectedClientId: '', foundUsers: [], searchLoading: false, newClientName: '', newClientPhone: '' };

    test('walk-in, existing account and new client payloads', () => {
        expect(slotClientPayload(base)).toEqual({ ok: true, payload: { clientId: null, clientName: null, clientPhone: null } });
        const found = [{ id: 'u1', full_name: 'Айбек', email: null, phone: null }];
        expect(slotClientPayload({ ...base, mode: 'existing', foundUsers: found, selectedClientId: 'u2' }))
            .toEqual({ ok: false, error: 'manageStaff.bookings.desk.errors.selectClient' });
        expect(slotClientPayload({ ...base, mode: 'existing', foundUsers: found, selectedClientId: 'u1' }))
            .toEqual({ ok: true, payload: { clientId: 'u1', clientName: null, clientPhone: null } });
        expect(slotClientPayload({ ...base, mode: 'new', newClientName: 'Айбек', newClientPhone: '0555' }))
            .toEqual({ ok: false, error: 'ui.phone.invalid' });
        expect(slotClientPayload({ ...base, mode: 'new', newClientName: ' Айбек ', newClientPhone: '+996555123456' }))
            .toEqual({ ok: true, payload: { clientId: null, clientName: 'Айбек', clientPhone: '+996555123456' } });
    });

    test('a new client: the button works at once and says what is missing; an account must be chosen first', () => {
        const fresh = { ...base, mode: 'new' as const };
        expect(canSubmitSlotClient(fresh)).toBe(true);
        expect(slotClientPayload(fresh)).toEqual({ ok: false, error: 'manageStaff.bookings.desk.errors.nameRequired' });
        expect(slotClientPayload({ ...fresh, newClientName: 'А' })).toEqual({ ok: false, error: 'ops.desk.errors.nameLength' });
        expect(slotClientPayload({ ...fresh, newClientName: 'Айбек' })).toEqual({ ok: false, error: 'manageStaff.bookings.desk.errors.phoneRequired' });

        const search = { ...base, mode: 'existing' as const, foundUsers: [{ id: 'u1' }] };
        expect(canSubmitSlotClient(search)).toBe(false);
        expect(canSubmitSlotClient({ ...search, selectedClientId: 'u1', searchLoading: true })).toBe(false);
        expect(canSubmitSlotClient({ ...search, selectedClientId: 'u1' })).toBe(true);
    });

    test('the internal booking body and unique slot starts', () => {
        expect(internalBookingInput({
            bizId: 'b', branchId: 'br', staffId: 's', serviceId: 'sv', startAt: '2030-01-07T05:00:00Z', minutes: 30,
            client: { clientId: null, clientName: 'A', clientPhone: '+996555123456' },
        })).toEqual({
            mode: 'simple', biz_id: 'b', branch_id: 'br', staff_id: 's', service_id: 'sv', start_at: '2030-01-07T05:00:00Z',
            duration_min: 30, client_id: null, client_name: 'A', client_phone: '+996555123456',
        });
        const slot = { staff_id: 's', branch_id: 'br', start_at: 'x', end_at: 'y' };
        expect(uniqueSlots([slot, { ...slot }, { ...slot, start_at: 'z' }])).toHaveLength(2);
    });
});

describe('server answers of refused commands', () => {
    test('the server text is shown when it is in the app language and not technical', () => {
        const ru = createTranslate('ru');
        const en = createTranslate('en');
        expect(isReadableServerMessage('У сотрудника есть история', 'ru')).toBe(true);
        expect(isReadableServerMessage('staff_action_failed', 'en')).toBe(false);
        expect(isReadableServerMessage('У сотрудника есть история', 'en')).toBe(false);
        const conflict = Object.assign(new Error('Есть будущие записи'), { status: 409 });
        expect(staffErrorMessage(conflict, 'fallback', ru)).toBe('Есть будущие записи');
        expect(staffErrorMessage(Object.assign(new Error('staff_action_failed'), { status: 500 }), 'fallback', en)).toBe(en('cabinet.error.unavailable'));
    });
});
