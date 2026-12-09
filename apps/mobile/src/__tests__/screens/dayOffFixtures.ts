import type {
    DayOffCell,
    DayOffCellState,
    DayOffMasterBoard,
    DayOffOccupant,
    DayOffTeamBoard,
    DayOffWeek,
} from '@shared-client/dayOff';

/** Day-off boards for the screen tests (CONTRACT §6 shapes). W = 2026-12-14, W+1 = 2026-12-21. */
export const W = '2026-12-14';
export const W1 = '2026-12-21';

export const dayOf = (weekStart: string, index: number) => {
    const date = new Date(`${weekStart}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
};

export function occupant(patch: Partial<DayOffOccupant> = {}): DayOffOccupant {
    return { staffId: 'staff-2', name: 'Бека', kind: 'picked', branchId: 'br-2', branchName: 'Юг', forced: false, ...patch };
}

export function cell(date: string, state: DayOffCellState, patch: Partial<DayOffCell> = {}): DayOffCell {
    const isoWeekday = (((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1) as DayOffCell['isoWeekday'];
    return {
        date, isoWeekday, state, occupants: [], mine: null, bookingsCount: 0,
        canPick: state === 'free', canCancel: false, ...patch,
    };
}

export function week(weekStart: string, states: DayOffCellState[], patch: Partial<DayOffWeek> = {}, cells: Record<number, Partial<DayOffCell>> = {}): DayOffWeek {
    return {
        weekStart,
        editable: weekStart === W1,
        used: 0,
        group: { key: 'br-1', branches: [{ id: 'br-1', name: 'Центр' }], via: [] },
        days: states.map((state, index) => cell(dayOf(weekStart, index), state, cells[index])),
        ...patch,
    };
}

export function window(patch: Partial<DayOffMasterBoard['window']> = {}): DayOffMasterBoard['window'] {
    return {
        now: '2026-12-15T06:00:00Z',
        timeZone: 'Asia/Bishkek',
        today: '2026-12-15',
        currentWeekStart: W,
        nextWeekStart: W1,
        opensAt: '2026-12-14T04:00:00Z',
        isOpen: true,
        freezesAt: '2026-12-20T18:00:00Z',
        ...patch,
    };
}

export function masterBoard(patch: Partial<DayOffMasterBoard> = {}, next?: DayOffWeek, current?: DayOffWeek): DayOffMasterBoard {
    return {
        enabled: true,
        mode: 'pick',
        quotaPerWeek: 1,
        window: window(),
        weeks: [
            current ?? week(W, ['past', 'frozen', 'frozen', 'frozen', 'frozen', 'frozen', 'not_working']),
            next ?? week(W1, ['free', 'free', 'free', 'free', 'free', 'free', 'not_working']),
        ],
        ...patch,
    };
}

export function teamBoard(patch: Partial<DayOffTeamBoard> = {}): DayOffTeamBoard {
    return {
        enabled: true,
        settings: { enabled: true, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 },
        window: window(),
        weekStart: W1,
        frozen: false,
        groups: [{
            key: 'br-1,br-2',
            branches: [{ id: 'br-1', name: 'Центр' }, { id: 'br-2', name: 'Юг' }],
            via: [{ staffId: 'staff-1', name: 'Айбек' }],
            staffIds: ['staff-1', 'staff-2', 'staff-3'],
            days: [0, 1, 2, 3, 4, 5, 6].map((index) => ({
                date: dayOf(W1, index),
                branchClosed: index === 6,
                conflict: false,
                occupants: index === 1 ? [occupant({ claimId: 'claim-2' })] : [],
            })),
        }],
        conflicts: [],
        staff: [
            { staffId: 'staff-1', name: 'Айбек', mode: 'pick', modeIsDefault: false, quotaPerWeek: 1, quotaIsDefault: true, used: 0, hasFixedDaysOff: true },
            { staffId: 'staff-2', name: 'Бека', mode: 'pick', modeIsDefault: false, quotaPerWeek: 1, quotaIsDefault: true, used: 1, hasFixedDaysOff: false },
            { staffId: 'staff-3', name: 'Азамат', mode: 'fixed', modeIsDefault: true, quotaPerWeek: 1, quotaIsDefault: true, used: 0, hasFixedDaysOff: false },
        ],
        ...patch,
    };
}

/** An ApiError-like rejection: status and the JSON body as `details`. */
export function httpError(status: number, error: string, details: Record<string, unknown> = {}, message = 'server text') {
    return Object.assign(new Error(message), { status, details: { ok: false, error, message, details } });
}
