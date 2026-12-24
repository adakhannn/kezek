import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField, { FieldGroup } from '../../components/ui/FormField';
import Section from '../../components/ui/Section';
import { RadioRow, SwitchRow } from '../../components/ui/SelectionRow';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { getApiErrorStatus } from '../../lib/errors';
import { catalogApi, catalogKeys, type BusinessSettings, type WalkInQueueSettingsRead } from '../manage/catalog/catalogApi';
import { useBusinessSections } from '../manage/sections/useBusinessSections';
import { catalogErrorText } from '../manage/catalog/catalogErrors';

type Mode = WalkInQueueSettingsRead['mode'];

const MODES: { mode: Mode; label: MobileI18nKey; hint?: MobileI18nKey }[] = [
    { mode: 'off', label: 'queue.settings.mode.off' },
    { mode: 'staff', label: 'queue.settings.mode.staff', hint: 'queue.settings.mode.staffHint' },
    { mode: 'clients', label: 'queue.settings.mode.clients', hint: 'queue.settings.mode.clientsHint' },
];

/** How the queue lives with the bookings by time, in the owner's words. */
const TOGETHER: MobileI18nKey[] = [
    'queue.settings.together.free', 'queue.settings.together.sooner', 'queue.settings.together.later', 'queue.settings.together.online', 'queue.settings.together.staff',
];

/** The database bounds (businesses_walk_in_settings_check). */
export const QUEUE_LIMITS = {
    maxWaiting: { min: 1, max: 20 },
    maxWaitMin: { min: 15, max: 480 },
    callTimeoutMin: { min: 1, max: 30 },
} as const;

/** Join radii the owner picks from (50..5000 m); null = no check. */
const RADII = [100, 200, 300, 500, 1000];

type Limit = keyof typeof QUEUE_LIMITS;
type Message = { variant: 'success' | 'danger'; text: string } | null;

/** A whole number inside the bounds, or null. */
export function parseLimit(value: string, limit: Limit): number | null {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const number = Number(trimmed);
    const { min, max } = QUEUE_LIMITS[limit];
    return number >= min && number <= max ? number : null;
}

/**
 * «Живая очередь» of the business settings (docs/WALK_IN_QUEUE.md §6), saved through POST
 * /api/dashboard/contact-settings `walkInQueue`: off / reception and masters / also clients, the limits, and
 * for clients the join radius and «только к мастеру на смене».
 */
export default function WalkInQueueSettingsForm({ bizId, initial }: { bizId: string; initial: WalkInQueueSettingsRead }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [saved, setSaved] = useState(initial);
    const [mode, setMode] = useState<Mode>(initial.mode);
    // Changed on the «Разделы» screen meanwhile: the same value, shown here too.
    const [shownMode, setShownMode] = useState(initial.mode);
    if (shownMode !== initial.mode) {
        setShownMode(initial.mode);
        setSaved((current) => ({ ...current, mode: initial.mode }));
        setMode(initial.mode);
    }
    const [fields, setFields] = useState<Record<Limit, string>>({
        maxWaiting: String(initial.max_waiting),
        maxWaitMin: String(initial.max_wait_min),
        callTimeoutMin: String(initial.call_timeout_min),
    });
    const [radius, setRadius] = useState<number | null>(initial.join_radius_m);
    const financeIsOff = useBusinessSections({ bizId }).isOff('finance');
    const [requiresShift, setRequiresShift] = useState(initial.requires_shift);
    const [errors, setErrors] = useState<Partial<Record<Limit, string>>>({});
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message>(null);
    const [explained, setExplained] = useState(false);
    const radii = radius === null || RADII.includes(radius) ? RADII : [...RADII, radius].sort((a, b) => a - b);

    const save = async () => {
        const values = {} as Record<Limit, number>;
        const nextErrors: Partial<Record<Limit, string>> = {};
        for (const limit of Object.keys(QUEUE_LIMITS) as Limit[]) {
            const value = parseLimit(fields[limit], limit);
            if (value === null) nextErrors[limit] = t('queue.settings.range', { min: String(QUEUE_LIMITS[limit].min), max: String(QUEUE_LIMITS[limit].max) });
            else values[limit] = value;
        }
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) return;
        setSaving(true);
        setMessage(null);
        try {
            await catalogApi.saveSettings(bizId, {
                walkInQueue: { mode, ...values, joinRadiusM: radius, requiresShift },
            });
            const next: WalkInQueueSettingsRead = {
                mode,
                max_waiting: values.maxWaiting,
                max_wait_min: values.maxWaitMin,
                call_timeout_min: values.callTimeoutMin,
                join_radius_m: radius,
                requires_shift: requiresShift,
            };
            setSaved(next);
            queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, walk_in_queue: next });
            // The reception tab reads the mode from the board: it reads it again.
            void queryClient.invalidateQueries({ queryKey: ['reception-queue'] });
            setMessage({ variant: 'success', text: t('queue.settings.saved') });
        } catch (error) {
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('queue.settings.saveError'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    const changed = mode !== saved.mode || radius !== saved.join_radius_m || requiresShift !== saved.requires_shift
        || fields.maxWaiting !== String(saved.max_waiting) || fields.maxWaitMin !== String(saved.max_wait_min)
        || fields.callTimeoutMin !== String(saved.call_timeout_min);

    const limitField = (limit: Limit, label: MobileI18nKey, suffix: MobileI18nKey) => (
        <FormField
            label={t(label)}
            value={fields[limit]}
            onChangeText={(value) => { setFields((current) => ({ ...current, [limit]: value })); setErrors((current) => ({ ...current, [limit]: undefined })); setMessage(null); }}
            keyboardType="number-pad"
            suffix={t(suffix)}
            hint={errors[limit] ? undefined : t('queue.settings.range', { min: String(QUEUE_LIMITS[limit].min), max: String(QUEUE_LIMITS[limit].max) })}
            error={errors[limit]}
            testID={`queue-settings-${limit}`}
        />
    );

    return (
        <Section title={t('queue.settings.title')} caption={t('queue.settings.caption')} testID="settings-walk-in-queue">
            <Button
                title={t('queue.settings.together')}
                onPress={() => setExplained((shown) => !shown)}
                variant="ghost"
                size="sm"
                accessibilityHint={t(explained ? 'queue.settings.together.hide' : 'queue.settings.together.show')}
                testID="queue-settings-together"
            />
            {explained ? (
                <View style={styles.together} testID="queue-settings-together-lines">
                    {TOGETHER.map((key) => <Text key={key} style={styles.line}>{`• ${t(key)}`}</Text>)}
                </View>
            ) : null}
            <Card variant="plain" padding="md">
                {MODES.map((option) => (
                    <RadioRow
                        key={option.mode}
                        label={t(option.label)}
                        hint={option.hint ? t(option.hint) : undefined}
                        selected={mode === option.mode}
                        onSelect={() => { setMode(option.mode); setMessage(null); }}
                        disabled={saving}
                        testID={`queue-settings-mode-${option.mode}`}
                    />
                ))}
            </Card>
            {mode !== 'off' ? (
                <FieldGroup title={t('queue.settings.limits')}>
                    {limitField('maxWaiting', 'queue.settings.maxWaiting', 'queue.settings.unitPeople')}
                    {limitField('maxWaitMin', 'queue.settings.maxWaitMin', 'queue.settings.unitMin')}
                    {limitField('callTimeoutMin', 'queue.settings.callTimeout', 'queue.settings.unitMin')}
                </FieldGroup>
            ) : null}
            {mode === 'clients' ? (
                <View style={styles.block}>
                    <FieldGroup title={t('queue.settings.radius')}>
                        <Card variant="plain" padding="md">
                            {radii.map((value) => (
                                <RadioRow
                                    key={value}
                                    label={t('queue.settings.radiusValue', { value: String(value) })}
                                    selected={radius === value}
                                    onSelect={() => { setRadius(value); setMessage(null); }}
                                    disabled={saving}
                                    testID={`queue-settings-radius-${value}`}
                                />
                            ))}
                            <RadioRow
                                label={t('queue.settings.radiusOff')}
                                selected={radius === null}
                                onSelect={() => { setRadius(null); setMessage(null); }}
                                disabled={saving}
                                testID="queue-settings-radius-off"
                            />
                        </Card>
                    </FieldGroup>
                    {/* Without «Финансы» nobody opens a shift, so the rule does not apply (docs/BUSINESS_SECTIONS.md). */}
                    {financeIsOff ? null : <Card variant="plain" padding="md">
                        <SwitchRow
                            label={t('queue.settings.requiresShift')}
                            hint={t('queue.settings.requiresShiftHint')}
                            value={requiresShift}
                            onChange={(value) => { setRequiresShift(value); setMessage(null); }}
                            disabled={saving}
                            testID="queue-settings-requires-shift"
                        />
                    </Card>}
                </View>
            ) : null}
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Button
                title={t('queue.settings.save')}
                onPress={() => void save()}
                loading={saving}
                disabled={!changed || saving}
                variant="outline"
                fullWidth
                testID="queue-settings-save"
            />
        </Section>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.md },
    together: { gap: space.sm },
    line: { ...typeScale.body, color: colors.text.secondary },
});
