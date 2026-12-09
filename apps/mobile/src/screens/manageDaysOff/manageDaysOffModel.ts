import type {
    DayOffGroup,
    DayOffLogItem,
    DayOffMode,
    DayOffOccupantKind,
    DayOffSettings,
    DayOffTeamStaff,
    DayOffWindow,
} from '@shared-client/dayOff';

import type { MobileI18nKey, Translate } from '../../i18n';
import { addDaysYmd, dayOffDayLabel, joinNames } from '../../lib/dayOff';

/** The weeks of the manager's board: W−1 (looking back), W, W+1 (the default) (CONTRACT §11 #10). */
export type WeekKey = 'prev' | 'current' | 'next';

export function weekStartOf(key: WeekKey, window: DayOffWindow): string {
    if (key === 'next') return window.nextWeekStart;
    if (key === 'current') return window.currentWeekStart;
    return addDaysYmd(window.currentWeekStart, -7);
}

/**
 * «Филиалы Центр и Юг — общий выходной (через Айбек)» (SPEC §2.1: without it the rule reads as a bug);
 * a single branch is just its name.
 */
export function groupLine(group: DayOffGroup, t: Translate): string {
    const branches = group.branches.map((branch) => branch.name);
    if (branches.length <= 1) return branches[0] ?? '';
    const title = t('manageDaysOff.groupTitle', { branches: joinNames(branches, t('manageDaysOff.and')) });
    const via = group.via.map((master) => master.name).filter(Boolean);
    return via.length ? `${title} (${t('manageDaysOff.groupVia', { names: via.join(', ') })})` : title;
}

const MODE_LABEL: Record<DayOffMode, MobileI18nKey> = {
    fixed: 'manageDaysOff.mode.fixed',
    pick: 'manageDaysOff.mode.pick',
};

export function modeLabel(mode: DayOffMode, t: Translate): string {
    return t(MODE_LABEL[mode] ?? MODE_LABEL.fixed);
}

/** «По умолчанию (Постоянные выходные)» for a master who follows the business default. */
export function staffModeLabel(staff: DayOffTeamStaff, settings: DayOffSettings, t: Translate): string {
    return staff.modeIsDefault ? t('manageDaysOff.mode.default', { mode: modeLabel(settings.defaultMode, t) }) : modeLabel(staff.mode, t);
}

/** «Выбирает сам · лимит 1 · выбрано 1»; a fixed-mode master has no quota line. */
export function staffLine(staff: DayOffTeamStaff, settings: DayOffSettings, t: Translate): string {
    const parts = [staffModeLabel(staff, settings, t)];
    if (staff.mode === 'pick') {
        parts.push(t('manageDaysOff.quotaShort', { quota: staff.quotaPerWeek }), t('manageDaysOff.usedShort', { used: staff.used }));
    }
    return parts.join(' · ');
}

const KIND_LABEL: Record<DayOffOccupantKind, MobileI18nKey> = {
    picked: 'manageDaysOff.kind.picked',
    assigned: 'manageDaysOff.kind.assigned',
    absence: 'manageDaysOff.kind.absence',
    fixed: 'manageDaysOff.kind.fixed',
};

export function occupantKindLabel(kind: DayOffOccupantKind, t: Translate): string {
    return t(KIND_LABEL[kind] ?? KIND_LABEL.picked);
}

const LOG_TEXT: Record<DayOffLogItem['action'], MobileI18nKey> = {
    picked: 'manageDaysOff.log.picked',
    assigned: 'manageDaysOff.log.assigned',
    cancelled: 'manageDaysOff.log.cancelled',
    released: 'manageDaysOff.log.released',
    auto_released: 'manageDaysOff.log.autoReleased',
    kept_over_rule: 'manageDaysOff.log.keptOverRule',
    absence_over_rule: 'manageDaysOff.log.absenceOverRule',
    mode_changed: 'manageDaysOff.log.modeChanged',
    quota_changed: 'manageDaysOff.log.quotaChanged',
    settings_changed: 'manageDaysOff.log.settingsChanged',
};

/** One log line in the app language; «после закрытия недели» marks a change in a frozen week. */
export function logText(item: DayOffLogItem, t: Translate): string {
    const key = LOG_TEXT[item.action];
    const text = key
        ? t(key, {
            staff: item.staffName ?? '',
            actor: item.actorName ?? t('manageDaysOff.log.system'),
            date: item.day ? dayOffDayLabel(item.day, t) : '',
        })
        : item.action;
    return item.frozen ? `${text} · ${t('manageDaysOff.log.frozenMark')}` : text;
}
