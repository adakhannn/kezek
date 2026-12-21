/**
 * The default split of a staff card: the `staff.percent_master` / `percent_salon` column defaults
 * (60 / 40) and the fallback the SQL shift commands use. One place for it (audit M17): a new staff
 * form starts from it, and the shared money arithmetic mirrors SQL with it.
 *
 * A screen never shows a split computed from these defaults: when the real percent is unknown
 * (no shift terms and no staff card terms in the answer), it shows «нет данных» instead.
 */
export const DEFAULT_PERCENT_MASTER = 60;
export const DEFAULT_PERCENT_SALON = 40;

function validPercent(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * The percent pair a shift's live split uses: the terms frozen on the shift, else the staff card's.
 * Null when neither pair is known: the caller shows «нет данных», never an invented split.
 */
export function knownSharePercents(
    shift: { percent_master?: number | null; percent_salon?: number | null } | null | undefined,
    staffPercentMaster: number | null | undefined,
    staffPercentSalon: number | null | undefined,
): { master: number; salon: number } | null {
    if (validPercent(shift?.percent_master) && validPercent(shift?.percent_salon)) {
        return { master: shift.percent_master, salon: shift.percent_salon };
    }
    if (validPercent(staffPercentMaster) && validPercent(staffPercentSalon)) {
        return { master: staffPercentMaster, salon: staffPercentSalon };
    }
    return null;
}
