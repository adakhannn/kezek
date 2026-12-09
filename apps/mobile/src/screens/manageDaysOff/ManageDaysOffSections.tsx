import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type {
    DayOffConflict,
    DayOffMode,
    DayOffOccupant,
    DayOffSettings,
    DayOffTeamGroup,
    DayOffTeamStaff,
} from '@shared-client/dayOff';

import Badge, { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChipGroup from '../../components/ui/ChipGroup';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Section from '../../components/ui/Section';
import { SwitchRow } from '../../components/ui/SelectionRow';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { dayOffDayLabel, joinNames } from '../../lib/dayOff';
import type { SettingsPatch } from './api';
import { groupLine, modeLabel, occupantKindLabel, staffLine } from './manageDaysOffModel';

const QUOTAS = ['0', '1', '2', '3', '4', '5', '6', '7'] as const;

/** On/off, the default mode and quota of new masters; the opening time is read-only in v1 (§11 #5). */
export function SettingsSection({ settings, busy, onChange }: {
    settings: DayOffSettings;
    busy: boolean;
    onChange: (patch: SettingsPatch) => void;
}) {
    const { t } = useLanguage();
    return (
        <Section title={t('manageDaysOff.settings')} testID="days-off-settings">
            <Card variant="plain" padding="md">
                <SwitchRow
                    label={t('manageDaysOff.enabled')}
                    value={settings.enabled}
                    onChange={(enabled) => onChange({ enabled })}
                    disabled={busy}
                    testID="days-off-enabled"
                />
                {settings.enabled ? (
                    <View style={styles.fields}>
                        <Text style={styles.label}>{t('manageDaysOff.defaultMode')}</Text>
                        <ChipGroup<DayOffMode>
                            layout="wrap"
                            options={[{ key: 'fixed', label: modeLabel('fixed', t) }, { key: 'pick', label: modeLabel('pick', t) }]}
                            value={settings.defaultMode}
                            onChange={(defaultMode) => onChange({ defaultMode })}
                            disabled={busy}
                            accessibilityLabel={t('manageDaysOff.defaultMode')}
                        />
                        <Text style={styles.label}>{t('manageDaysOff.defaultQuota')}</Text>
                        <ChipGroup
                            layout="wrap"
                            options={QUOTAS.map((key) => ({ key, label: key }))}
                            value={String(settings.defaultQuota) as (typeof QUOTAS)[number]}
                            onChange={(value) => onChange({ defaultQuota: Number(value) })}
                            disabled={busy}
                            accessibilityLabel={t('manageDaysOff.defaultQuota')}
                        />
                    </View>
                ) : null}
                <Text style={styles.note}>{t('manageDaysOff.opensAtNote')}</Text>
            </Card>
        </Section>
    );
}

/** Two people off in one group on one day (not counting decisions made over the rule, §11 #20). */
export function ConflictsSection({ conflicts, busy, onRemove, onKeep }: {
    conflicts: DayOffConflict[];
    busy: boolean;
    onRemove: (occupant: DayOffOccupant, date: string) => void;
    onKeep: (occupant: DayOffOccupant) => void;
}) {
    const { t } = useLanguage();
    if (!conflicts.length) return null;
    return (
        <Section title={t('manageDaysOff.conflicts')} testID="days-off-conflicts">
            {conflicts.map((conflict) => (
                <Card key={`${conflict.groupKey}:${conflict.date}`} variant="plain" padding="md" style={styles.conflict}>
                    <View style={styles.conflictHead}>
                        <Ionicons name="warning-outline" size={18} color={colors.tone.warning.fg} />
                        <Text style={styles.conflictText}>
                            {t('manageDaysOff.conflictLine', {
                                date: dayOffDayLabel(conflict.date, t),
                                names: joinNames(conflict.occupants.map((occupant) => occupant.name), t('manageDaysOff.and')),
                            })}
                        </Text>
                    </View>
                    {conflict.occupants.filter((occupant) => !!occupant.claimId && !occupant.forced).map((occupant) => (
                        <View key={occupant.claimId} style={styles.conflictRow}>
                            <Text style={styles.conflictName}>{occupant.name}</Text>
                            <View style={styles.conflictActions}>
                                <Button
                                    title={t('manageDaysOff.remove')}
                                    variant="outline"
                                    size="sm"
                                    onPress={() => onRemove(occupant, conflict.date)}
                                    disabled={busy}
                                    accessibilityLabel={`${t('manageDaysOff.remove')}: ${occupant.name}`}
                                />
                                <Button
                                    title={t('manageDaysOff.keepOverRule')}
                                    variant="ghost"
                                    size="sm"
                                    onPress={() => onKeep(occupant)}
                                    disabled={busy}
                                    accessibilityLabel={`${t('manageDaysOff.keepOverRule')}: ${occupant.name}`}
                                />
                            </View>
                        </View>
                    ))}
                </Card>
            ))}
        </Section>
    );
}

/** One group's seven days: who is off and why; a tap opens the day (assign, remove, keep). */
export function GroupCalendar({ group, onOpenDay }: { group: DayOffTeamGroup; onOpenDay: (date: string) => void }) {
    const { t } = useLanguage();
    return (
        <Section title={groupLine(group, t)} testID={`days-off-group-${group.key}`}>
            <ListGroup>
                {group.days.map((day) => {
                    const lines = day.occupants.length
                        ? day.occupants.map((occupant) => `${occupant.name} · ${occupantKindLabel(occupant.kind, t)}`)
                        : [t(day.branchClosed ? 'manageDaysOff.branchClosed' : 'manageDaysOff.free')];
                    const forced = day.occupants.some((occupant) => occupant.forced);
                    return (
                        <ListRow
                            key={day.date}
                            icon={day.conflict ? 'warning-outline' : day.occupants.length ? 'person-outline' : day.branchClosed ? 'moon-outline' : 'ellipse-outline'}
                            iconTone={day.conflict ? 'warning' : day.occupants.length ? 'accent' : 'neutral'}
                            title={dayOffDayLabel(day.date, t)}
                            subtitle={lines.join('\n')}
                            subtitleNumberOfLines={6}
                            trailing={day.conflict
                                ? <StatusPill label={t('manageDaysOff.conflicts')} tone="warning" />
                                : forced ? <Badge label={t('manageDaysOff.overRuleBadge')} tone="neutral" /> : undefined}
                            onPress={() => onOpenDay(day.date)}
                            testID={`days-off-team-day-${group.key}-${day.date}`}
                        />
                    );
                })}
            </ListGroup>
        </Section>
    );
}

/** Mode and quota of every master; «Перевести всех на «Выбирает сам»». */
export function StaffSection({ staff, settings, busy, onOpen, onAllToPick, onFill }: {
    staff: DayOffTeamStaff[];
    settings: DayOffSettings;
    busy: boolean;
    onOpen: (member: DayOffTeamStaff) => void;
    onAllToPick: () => void;
    onFill: (member: DayOffTeamStaff) => void;
}) {
    const { t } = useLanguage();
    const anyFixed = staff.some((member) => member.mode !== 'pick');
    return (
        <Section title={t('manageDaysOff.staffTitle')} testID="days-off-staff">
            <ListGroup>
                {staff.map((member) => (
                    <View key={member.staffId}>
                        <ListRow
                            icon={member.mode === 'pick' ? 'hand-left-outline' : 'calendar-outline'}
                            title={member.name}
                            subtitle={staffLine(member, settings, t)}
                            onPress={() => onOpen(member)}
                            testID={`days-off-staff-${member.staffId}`}
                        />
                        {member.mode === 'pick' && member.hasFixedDaysOff ? (
                            <ListRow
                                icon="alert-circle-outline"
                                iconTone="warning"
                                title={t('manageDaysOff.fixedDaysLeft')}
                                subtitle={t('manageDaysOff.fillByBranchHours')}
                                onPress={() => onFill(member)}
                                numberOfLines={2}
                                testID={`days-off-fill-${member.staffId}`}
                            />
                        ) : null}
                    </View>
                ))}
            </ListGroup>
            {anyFixed ? (
                <Button title={t('manageDaysOff.allToPick')} variant="outline" onPress={onAllToPick} disabled={busy} fullWidth />
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    fields: { gap: space.sm, paddingTop: space.sm },
    label: { ...typeScale.caption, color: colors.text.secondary, marginTop: space.xs },
    note: { ...typeScale.caption, color: colors.text.tertiary, marginTop: space.md },
    conflict: { gap: space.md },
    conflictHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
    conflictText: { ...typeScale.bodyStrong, color: colors.text.primary, flex: 1 },
    conflictRow: { gap: space.sm },
    conflictName: { ...typeScale.body, color: colors.text.primary },
    conflictActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
