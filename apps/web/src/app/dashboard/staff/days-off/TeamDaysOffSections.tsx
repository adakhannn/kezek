'use client';

import type { DayOffLogItem, DayOffMode, DayOffOccupant, DayOffSettings, DayOffTeamBoard, DayOffTeamGroup, DayOffTeamStaff } from '@shared-client/dayOff';
import type { ReactNode } from 'react';

import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import {
    dayLabel,
    dayMonthLabel,
    fillDayOffText as fill,
    groupTitle,
    joinNames,
    localDay,
    logLine,
    timeLabel,
    weekdayLabel,
    type DayOffLocale,
    type DayOffT,
} from '@/lib/dayOff/dayOffView';

/** Sections of /dashboard/staff/days-off; the page (TeamDaysOffClient) owns the state and the requests. */

const CARD = 'space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5';
const SELECT = 'min-h-11 w-full rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-sm text-[var(--text-primary)] disabled:opacity-60';
const QUOTAS = [0, 1, 2, 3, 4, 5, 6, 7];

export function Card({ title, children, action, testId }: { title: string; children: ReactNode; action?: ReactNode; testId?: string }) {
    return (
        <section className={CARD} data-testid={testId}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">{title}</h2>
                {action}
            </div>
            {children}
        </section>
    );
}

export function SettingsSection({ settings, busy, t, onChange }: {
    settings: DayOffSettings;
    busy: boolean;
    t: DayOffT;
    onChange: (patch: Partial<Pick<DayOffSettings, 'enabled' | 'defaultMode' | 'defaultQuota'>>) => void;
}) {
    return (
        <Card title={t('manageDaysOff.settings')} testId="days-off-settings">
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
                <span className="font-medium text-[var(--text-primary)]">{t('manageDaysOff.enabled')}</span>
                <input type="checkbox" role="switch" className="h-6 w-11 shrink-0 cursor-pointer accent-[var(--ink-fill)]"
                    checked={settings.enabled} disabled={busy} aria-checked={settings.enabled}
                    onChange={(event) => onChange({ enabled: event.target.checked })} data-testid="days-off-enabled" />
            </label>
            {!settings.enabled && <p className="text-sm text-[var(--text-secondary)]">{t('manageDaysOff.disabledNote')}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
                <label className="min-w-0 space-y-2">
                    <span className="block text-sm font-medium text-[var(--text-secondary)]">{t('manageDaysOff.defaultMode')}</span>
                    <select className={SELECT} value={settings.defaultMode} disabled={busy} data-testid="days-off-default-mode"
                        onChange={(event) => onChange({ defaultMode: event.target.value as DayOffMode })}>
                        <option value="fixed">{t('manageDaysOff.mode.fixed')}</option>
                        <option value="pick">{t('manageDaysOff.mode.pick')}</option>
                    </select>
                </label>
                <label className="min-w-0 space-y-2">
                    <span className="block text-sm font-medium text-[var(--text-secondary)]">{t('manageDaysOff.defaultQuota')}</span>
                    <select className={SELECT} value={settings.defaultQuota} disabled={busy}
                        onChange={(event) => onChange({ defaultQuota: Number(event.target.value) })}>
                        {QUOTAS.map((quota) => <option key={quota} value={quota}>{quota}</option>)}
                    </select>
                </label>
            </div>
            <ul className="space-y-1 text-sm text-[var(--text-muted)]">
                <li>{t('manageDaysOff.opensAtNote')}</li>
                <li>{t('manageDaysOff.publishHint')}</li>
            </ul>
        </Card>
    );
}

export function StaffSection({ board, busy, t, onMode, onQuota, onAllToPick }: {
    board: DayOffTeamBoard;
    busy: boolean;
    t: DayOffT;
    onMode: (member: DayOffTeamStaff, mode: DayOffMode | null) => void;
    onQuota: (member: DayOffTeamStaff, quota: number | null) => void;
    onAllToPick: () => void;
}) {
    const locked = busy || !board.enabled;
    const defaultModeLabel = t(`manageDaysOff.mode.${board.settings.defaultMode}`);
    const everyonePicks = board.staff.length > 0 && board.staff.every((member) => member.mode === 'pick' && !member.modeIsDefault);
    return (
        <Card title={t('manageDaysOff.staffTitle')} testId="days-off-staff"
            action={board.staff.length > 0 && !everyonePicks
                ? <Button type="button" size="sm" variant="secondary" className="w-full whitespace-normal sm:w-auto" disabled={locked} onClick={onAllToPick}>{t('manageDaysOff.allToPick')}</Button>
                : undefined}>
            {board.staff.length <= 1 && <p className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.singleMasterHint')}</p>}
            <ul className="divide-y divide-[var(--border-subtle)]">
                {board.staff.map((member) => (
                    <li key={member.staffId} className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)] sm:items-center" data-testid={`days-off-staff-${member.staffId}`}>
                        <div className="min-w-0">
                            <div className="font-semibold text-[var(--text-primary)]">{member.name}</div>
                            <div className="text-sm text-[var(--text-muted)]">
                                {t('manageDaysOff.used')}: {member.used} / {member.mode === 'pick' ? member.quotaPerWeek : '—'}
                            </div>
                            {member.hasFixedDaysOff && (
                                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                                    <Badge variant="warning">{t('manageDaysOff.fixedDaysLeft')}</Badge>
                                    <Link className="font-semibold text-[var(--accent-text)] underline" href={`/dashboard/staff/${member.staffId}/schedule`}>
                                        {t('manageDaysOff.fillByBranchHours')}
                                    </Link>
                                </div>
                            )}
                        </div>
                        <label className="space-y-1">
                            <span className="block text-xs text-[var(--text-muted)]">{t('manageDaysOff.mode')}</span>
                            <select className={SELECT} disabled={locked} aria-label={`${t('manageDaysOff.mode')}: ${member.name}`}
                                value={member.modeIsDefault ? 'default' : member.mode}
                                onChange={(event) => onMode(member, event.target.value === 'default' ? null : event.target.value as DayOffMode)}>
                                <option value="default">{fill(t('manageDaysOff.mode.default'), { mode: defaultModeLabel })}</option>
                                <option value="fixed">{t('manageDaysOff.mode.fixed')}</option>
                                <option value="pick">{t('manageDaysOff.mode.pick')}</option>
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span className="block text-xs text-[var(--text-muted)]">{t('manageDaysOff.quota')}</span>
                            <select className={SELECT} disabled={locked} aria-label={`${t('manageDaysOff.quota')}: ${member.name}`}
                                value={member.quotaIsDefault ? 'default' : String(member.quotaPerWeek)}
                                onChange={(event) => onQuota(member, event.target.value === 'default' ? null : Number(event.target.value))}>
                                <option value="default">{fill(t('manageDaysOff.quotaDefault'), { quota: board.settings.defaultQuota })}</option>
                                {QUOTAS.map((quota) => <option key={quota} value={quota}>{quota}</option>)}
                            </select>
                        </label>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

function occupantKind(occupant: DayOffOccupant, t: DayOffT): string {
    return t(`manageDaysOff.kind.${occupant.kind}`);
}

export function ConflictsSection({ board, busy, t, locale, canEdit, onRemove, onKeep }: {
    board: DayOffTeamBoard;
    busy: boolean;
    t: DayOffT;
    locale: DayOffLocale;
    canEdit: (date: string) => boolean;
    onRemove: (occupant: DayOffOccupant, date: string) => void;
    onKeep: (occupant: DayOffOccupant) => void;
}) {
    return (
        <Card title={t('manageDaysOff.conflicts')} testId="days-off-conflicts">
            {board.conflicts.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.noConflicts')}</p>
            ) : (
                <ul className="space-y-3">
                    {board.conflicts.map((conflict) => (
                        <li key={`${conflict.groupKey}:${conflict.date}`} className="space-y-2 rounded-[var(--radius-card)] border border-[color:color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[var(--status-warning-soft)] p-3">
                            <p className="font-semibold text-[var(--text-primary)]">
                                {fill(t('manageDaysOff.conflictLine'), {
                                    date: dayLabel(conflict.date, locale),
                                    names: joinNames(conflict.occupants.map((occupant) => occupant.name), t),
                                })}
                            </p>
                            <ul className="space-y-2">
                                {conflict.occupants.map((occupant) => (
                                    <li key={`${occupant.staffId}:${occupant.kind}`} className="flex flex-wrap items-center gap-2 text-sm">
                                        <span className="font-medium text-[var(--text-primary)]">{occupant.name}</span>
                                        <span className="text-[var(--text-muted)]">{occupantKind(occupant, t)}{occupant.branchName ? ` · ${occupant.branchName}` : ''}</span>
                                        {occupant.claimId && canEdit(conflict.date) && (
                                            <span className="ml-auto flex flex-wrap gap-2">
                                                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onKeep(occupant)}>{t('manageDaysOff.keepOverRule')}</Button>
                                                <Button type="button" size="sm" variant="danger" disabled={busy} onClick={() => onRemove(occupant, conflict.date)}>{t('manageDaysOff.remove')}</Button>
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

export function GroupBoard({ group, board, busy, t, locale, canEdit, onAssign, onRemove }: {
    group: DayOffTeamGroup;
    board: DayOffTeamBoard;
    busy: boolean;
    t: DayOffT;
    locale: DayOffLocale;
    canEdit: (date: string) => boolean;
    onAssign: (group: DayOffTeamGroup, date: string) => void;
    onRemove: (occupant: DayOffOccupant, date: string) => void;
}) {
    const { title, via } = groupTitle(group, t);
    const names = new Map(board.staff.map((member) => [member.staffId, member.name]));
    return (
        <section className={CARD} data-testid="days-off-group" data-group={group.key}>
            <div>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">{title}</h2>
                {via && <p className="text-sm text-[var(--text-secondary)]">{via}</p>}
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                    {group.staffIds.map((id) => names.get(id)).filter(Boolean).join(', ')}
                </p>
            </div>
            <ol className="grid gap-2 lg:grid-cols-7">
                {group.days.map((day) => {
                    const editable = board.enabled && canEdit(day.date) && !day.branchClosed;
                    return (
                        <li key={day.date} data-date={day.date}
                            className={`flex flex-col gap-2 rounded-[var(--radius-card)] border p-3 ${day.conflict
                                ? 'border-[color:color-mix(in_srgb,var(--status-warning)_50%,transparent)] bg-[var(--status-warning-soft)]'
                                : 'border-[var(--border-subtle)] bg-[var(--surface-raised)]'}`}>
                            <div className="flex items-baseline justify-between gap-2 lg:block">
                                <span className="text-xs uppercase text-[var(--text-muted)]">{weekdayLabel(day.date, locale)}</span>
                                <span className="text-sm font-semibold text-[var(--text-primary)] lg:block">{dayMonthLabel(day.date, locale)}</span>
                            </div>
                            {day.branchClosed && <span className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.branchClosed')}</span>}
                            {!day.branchClosed && day.occupants.length === 0 && (
                                <span className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.free')}</span>
                            )}
                            <ul className="space-y-1.5">
                                {day.occupants.map((occupant) => (
                                    <li key={`${occupant.staffId}:${occupant.kind}`} className="text-sm">
                                        <div className="font-medium text-[var(--text-primary)]">{occupant.name}</div>
                                        <div className="text-xs text-[var(--text-muted)]">
                                            {occupantKind(occupant, t)}{occupant.branchName && group.branches.length > 1 ? ` · ${occupant.branchName}` : ''}
                                        </div>
                                        {occupant.forced && <Badge variant="warning" size="sm" className="mt-1">{t('manageDaysOff.overRuleBadge')}</Badge>}
                                        {occupant.claimId && editable && (
                                            <button type="button" disabled={busy}
                                                className="mt-1 min-h-8 text-xs font-semibold text-[var(--status-danger)] underline disabled:opacity-60"
                                                onClick={() => onRemove(occupant, day.date)}>
                                                {t('manageDaysOff.remove')}
                                            </button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            {editable && (
                                <Button type="button" size="sm" variant="ghost" className="mt-auto self-start whitespace-nowrap lg:self-stretch" disabled={busy}
                                    aria-label={`${t('manageDaysOff.assign')}: ${dayLabel(day.date, locale)}`}
                                    onClick={() => onAssign(group, day.date)} data-testid="days-off-assign">
                                    {`+ ${t('manageDaysOff.assignSubmit')}`}
                                </Button>
                            )}
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}

export function LogSection({ items, hasMore, busy, t, locale, timeZone, onMore }: {
    items: DayOffLogItem[];
    hasMore: boolean;
    busy: boolean;
    t: DayOffT;
    locale: DayOffLocale;
    timeZone: string;
    onMore: () => void;
}) {
    return (
        <Card title={t('manageDaysOff.log')} testId="days-off-log">
            {items.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.log.empty')}</p>
            ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                    {items.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
                            <span className="text-[var(--text-primary)]">
                                {logLine(item, t, locale)}
                                {item.frozen && <span className="text-[var(--text-muted)]"> · {t('manageDaysOff.log.frozenMark')}</span>}
                                {item.forced && <Badge variant="warning" size="sm" className="ml-2">{t('manageDaysOff.overRuleBadge')}</Badge>}
                            </span>
                            <time className="text-xs text-[var(--text-muted)]" dateTime={item.at}>
                                {dayLabel(localDay(item.at, timeZone), locale)}, {timeLabel(item.at, timeZone)}
                            </time>
                        </li>
                    ))}
                </ul>
            )}
            {hasMore && <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onMore}>{t('manageDaysOff.log.more')}</Button>}
        </Card>
    );
}
