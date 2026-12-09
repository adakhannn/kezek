import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { DayOffMode, DayOffOccupant, DayOffSettings, DayOffTeamGroup, DayOffTeamStaff } from '@shared-client/dayOff';

import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import { RadioRow } from '../../components/ui/SelectionRow';
import Sheet from '../../components/ui/Sheet';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { dayOffDayLabel } from '../../lib/dayOff';
import type { ProfilePatch } from './api';
import { groupLine, modeLabel, occupantKindLabel, staffLine } from './manageDaysOffModel';

/**
 * One day of a group: who is off (remove, keep a conflict over the rule) and the masters of the group to
 * put on a day off. A past day is read-only (the server refuses DAY_OFF_PAST).
 */
export function DaySheet({ group, date, staff, settings, past, busy, onClose, onAssign, onRemove, onKeep }: {
    group: DayOffTeamGroup | null;
    date: string | null;
    staff: DayOffTeamStaff[];
    settings: DayOffSettings;
    past: boolean;
    busy: boolean;
    onClose: () => void;
    onAssign: (member: DayOffTeamStaff, date: string) => void;
    onRemove: (occupant: DayOffOccupant, date: string) => void;
    onKeep: (occupant: DayOffOccupant) => void;
}) {
    const { t } = useLanguage();
    const day = group && date ? group.days.find((item) => item.date === date) ?? null : null;
    const busyIds = new Set(day?.occupants.map((occupant) => occupant.staffId) ?? []);
    const members = group ? staff.filter((member) => group.staffIds.includes(member.staffId) && !busyIds.has(member.staffId)) : [];

    return (
        <Sheet visible={!!day} onClose={onClose} title={date ? dayOffDayLabel(date, t) : undefined} testID="days-off-day-sheet">
            {group && day && date ? (
                <View style={styles.sheet}>
                    {group.branches.length > 1 ? <Text style={styles.caption}>{groupLine(group, t)}</Text> : null}
                    {day.branchClosed ? <Text style={styles.caption}>{t('manageDaysOff.branchClosed')}</Text> : null}

                    <Text style={styles.heading}>{t('manageDaysOff.whoIsOff')}</Text>
                    {day.occupants.length ? (
                        <View style={styles.occupants}>
                            {day.occupants.map((occupant) => (
                                <View key={`${occupant.staffId}:${occupant.kind}`} style={styles.occupant} testID={`days-off-occupant-${occupant.staffId}`}>
                                    <View style={styles.occupantHead}>
                                        <Text style={styles.name}>{occupant.name}</Text>
                                        <Text style={styles.kind}>{occupantKindLabel(occupant.kind, t)}</Text>
                                        {occupant.forced ? <Badge label={t('manageDaysOff.overRuleBadge')} tone="neutral" /> : null}
                                    </View>
                                    {occupant.claimId && !past ? (
                                        <View style={styles.actions}>
                                            <Button
                                                title={t('manageDaysOff.remove')}
                                                variant="outline"
                                                size="sm"
                                                disabled={busy}
                                                onPress={() => onRemove(occupant, date)}
                                                accessibilityLabel={`${t('manageDaysOff.remove')}: ${occupant.name}`}
                                            />
                                            {day.conflict && !occupant.forced ? (
                                                <Button
                                                    title={t('manageDaysOff.keepOverRule')}
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={busy}
                                                    onPress={() => onKeep(occupant)}
                                                    accessibilityLabel={`${t('manageDaysOff.keepOverRule')}: ${occupant.name}`}
                                                />
                                            ) : null}
                                        </View>
                                    ) : null}
                                </View>
                            ))}
                        </View>
                    ) : (
                        <Text style={styles.caption}>{t('manageDaysOff.free')}</Text>
                    )}

                    {past ? null : (
                        <>
                            <Text style={styles.heading}>{t('manageDaysOff.assignTo')}</Text>
                            {members.length ? (
                                <ListGroup>
                                    {members.map((member) => (
                                        <ListRow
                                            key={member.staffId}
                                            icon="add-circle-outline"
                                            title={member.name}
                                            subtitle={staffLine(member, settings, t)}
                                            onPress={() => onAssign(member, date)}
                                            disabled={busy}
                                            chevron={false}
                                            accessibilityHint={t('manageDaysOff.assign')}
                                            testID={`days-off-assign-${member.staffId}`}
                                        />
                                    ))}
                                </ListGroup>
                            ) : (
                                <Text style={styles.caption}>{t('manageDaysOff.nobodyToAssign')}</Text>
                            )}
                        </>
                    )}
                </View>
            ) : null}
        </Sheet>
    );
}

type ModeChoice = 'default' | DayOffMode;
type QuotaChoice = 'default' | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7';
const QUOTA_CHOICES: QuotaChoice[] = ['default', '0', '1', '2', '3', '4', '5', '6', '7'];

/** Mode and weekly quota of one master; null in the patch returns a value to the business default. */
export function ProfileSheet({ member, settings, busy, onClose, onSave }: {
    member: DayOffTeamStaff | null;
    settings: DayOffSettings;
    busy: boolean;
    onClose: () => void;
    onSave: (member: DayOffTeamStaff, patch: ProfilePatch) => void;
}) {
    const { t } = useLanguage();
    const [mode, setMode] = useState<ModeChoice>('default');
    const [quota, setQuota] = useState<QuotaChoice>('default');

    useEffect(() => {
        if (!member) return;
        setMode(member.modeIsDefault ? 'default' : member.mode);
        setQuota(member.quotaIsDefault ? 'default' : (String(member.quotaPerWeek) as QuotaChoice));
    }, [member]);

    const save = () => {
        if (!member) return;
        const patch: ProfilePatch = {};
        const initialMode: ModeChoice = member.modeIsDefault ? 'default' : member.mode;
        const initialQuota: QuotaChoice = member.quotaIsDefault ? 'default' : (String(member.quotaPerWeek) as QuotaChoice);
        if (mode !== initialMode) patch.mode = mode === 'default' ? null : mode;
        if (quota !== initialQuota) patch.quotaPerWeek = quota === 'default' ? null : Number(quota);
        if (!('mode' in patch) && !('quotaPerWeek' in patch)) {
            onClose();
            return;
        }
        onSave(member, patch);
    };

    return (
        <Sheet visible={!!member} onClose={onClose} title={member?.name} testID="days-off-profile-sheet">
            {member ? (
                <View style={styles.sheet}>
                    <Text style={styles.heading}>{t('manageDaysOff.mode')}</Text>
                    <View>
                        <RadioRow
                            label={t('manageDaysOff.mode.default', { mode: modeLabel(settings.defaultMode, t) })}
                            selected={mode === 'default'}
                            onSelect={() => setMode('default')}
                        />
                        <RadioRow label={modeLabel('fixed', t)} selected={mode === 'fixed'} onSelect={() => setMode('fixed')} />
                        <RadioRow label={modeLabel('pick', t)} selected={mode === 'pick'} onSelect={() => setMode('pick')} />
                    </View>
                    <Text style={styles.heading}>{t('manageDaysOff.quota')}</Text>
                    <ChipGroup<QuotaChoice>
                        layout="wrap"
                        options={QUOTA_CHOICES.map((key) => ({
                            key,
                            label: key === 'default' ? t('manageDaysOff.quotaDefault', { quota: settings.defaultQuota }) : key,
                        }))}
                        value={quota}
                        onChange={setQuota}
                        accessibilityLabel={t('manageDaysOff.quota')}
                    />
                    <Button title={t('manageDaysOff.save')} onPress={save} loading={busy} fullWidth testID="days-off-profile-save" />
                </View>
            ) : null}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    sheet: { gap: space.md, paddingBottom: space.lg },
    caption: { ...typeScale.callout, color: colors.text.secondary },
    heading: { ...typeScale.label, color: colors.text.secondary, textTransform: 'uppercase', marginTop: space.sm },
    occupants: { gap: space.md },
    occupant: { gap: space.sm },
    occupantHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
    kind: { ...typeScale.caption, color: colors.text.secondary },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
