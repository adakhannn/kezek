import type { Ionicons } from '@expo/vector-icons';
import type { DayOffCell, DayOffCellState, DayOffMasterBoard, DayOffWeek } from '@shared-client/dayOff';

import type { Tone } from '../../constants/theme';
import type { MobileI18nKey, Translate } from '../../i18n';
import { translatePlural } from '../../i18n';
import { occupantText } from '../../lib/dayOff';

type IconName = keyof typeof Ionicons.glyphMap;

/** Every cell state has an icon, a tone and a label (CONTRACT §9: no state is drawn by colour alone). */
export const CELL_LOOK: Record<DayOffCellState, { icon: IconName; tone: Tone; label: MobileI18nKey }> = {
    mine: { icon: 'checkmark-circle', tone: 'success', label: 'staffDaysOff.state.mine' },
    free: { icon: 'add-circle-outline', tone: 'accent', label: 'staffDaysOff.state.free' },
    taken: { icon: 'person-outline', tone: 'neutral', label: 'staffDaysOff.error.taken' },
    over_rule: { icon: 'warning-outline', tone: 'warning', label: 'staffDaysOff.state.overRule' },
    not_working: { icon: 'remove-circle-outline', tone: 'neutral', label: 'staffDaysOff.state.notWorking' },
    frozen: { icon: 'lock-closed-outline', tone: 'neutral', label: 'staffDaysOff.state.frozen' },
    not_open: { icon: 'time-outline', tone: 'neutral', label: 'staffDaysOff.state.notOpen' },
    past: { icon: 'checkmark-done-outline', tone: 'neutral', label: 'staffDaysOff.state.past' },
    has_bookings: { icon: 'calendar-outline', tone: 'warning', label: 'staffDaysOff.state.hasBookings' },
};

export type CellView = {
    icon: IconName;
    tone: Tone;
    /** The lines under the day: the state, then who takes the day. */
    lines: string[];
    action: 'pick' | 'cancel' | 'bookings' | null;
};

/**
 * What one day row says. A taken day names its occupants instead of a bare «Занято»; the master's own
 * name is never listed as an occupant of their own day.
 */
export function cellView(cell: DayOffCell, week: DayOffWeek, staffId: string | null, t: Translate): CellView {
    const look = CELL_LOOK[cell.state] ?? CELL_LOOK.not_working;
    const showBranch = (week.group?.branches.length ?? 0) > 1;
    const others = cell.occupants.filter((occupant) => occupant.staffId !== staffId).map((occupant) => occupantText(occupant, t, showBranch));
    const lines: string[] = [];
    if (cell.state === 'mine') {
        lines.push(t(look.label));
        if (cell.mine?.source === 'manager') lines.push(t('staffDaysOff.state.assignedByManager'));
    } else if (cell.state === 'taken' && others.length > 0) {
        // «Выбрал: Бека (филиал 2)» says more than «Этот день уже занят».
    } else {
        lines.push(t(look.label));
    }
    if (cell.state === 'has_bookings' && cell.bookingsCount > 0) {
        lines.push(translatePlural(t, 'staffDaysOff.bookings', cell.bookingsCount));
    }
    if (cell.state !== 'mine') lines.push(...others);
    const action = cell.canCancel ? 'cancel'
        : cell.canPick ? 'pick'
            : cell.state === 'has_bookings' ? 'bookings'
                : null;
    return { icon: look.icon, tone: look.tone, lines, action };
}

/** The editable week (W+1) and the read-only current one (W), next week first: it is the one to act on. */
export function boardWeeks(board: DayOffMasterBoard): { current: DayOffWeek; next: DayOffWeek } {
    return { current: board.weeks[0], next: board.weeks[1] };
}

/** The master cannot pick at all: «Постоянные» or a quota of 0 (SPEC §2.5). */
export function isReadOnlyMode(board: DayOffMasterBoard): boolean {
    return board.mode === 'fixed' || board.quotaPerWeek <= 0;
}
