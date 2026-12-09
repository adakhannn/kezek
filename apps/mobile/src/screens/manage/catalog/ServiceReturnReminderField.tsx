import { StyleSheet, View } from 'react-native';
import type { ReturnReminderMode, ServiceReturnReminder } from '@shared-client/returnReminders';

import Card from '../../../components/ui/Card';
import FormField from '../../../components/ui/FormField';
import Section from '../../../components/ui/Section';
import { RadioRow } from '../../../components/ui/SelectionRow';
import { space } from '../../../constants/theme';
import { useLanguage, type Translate } from '../../../i18n';
import { parseReturnDays } from '../../returnReminder/returnReminderApi';

/** The field while editing: the days stay text until the save. */
export type ReturnReminderDraft = { mode: ReturnReminderMode; daysText: string };

export function draftFromReturnReminder(value: ServiceReturnReminder): ReturnReminderDraft {
    return { mode: value.mode, daysText: value.mode === 'days' && value.days !== null ? String(value.days) : '' };
}

/** The value to save, or an error text when «Через N дней» has no valid term (7..365). */
export function returnReminderFromDraft(draft: ReturnReminderDraft, t: Translate): { value: ServiceReturnReminder } | { error: string } {
    if (draft.mode !== 'days') return { value: { mode: draft.mode, days: null } };
    const days = parseReturnDays(draft.daysText);
    return days === null ? { error: t('returnReminders.daysError') } : { value: { mode: 'days', days } };
}

export function sameReturnReminder(a: ServiceReturnReminder, b: ServiceReturnReminder): boolean {
    return a.mode === b.mode && (a.mode !== 'days' || a.days === b.days);
}

/**
 * «Напоминание о повторном визите» of a service (return reminders CONTRACT §5B): «Как у бизнеса (30 дн.)» /
 * «Через N дней» / «Не напоминать», for the whole service group (every branch copy). Saved by its own request
 * after the service itself (ServiceEditScreen).
 */
export function ServiceReturnReminderField({ value, onChange, businessDays, error }: {
    value: ReturnReminderDraft;
    onChange: (next: ReturnReminderDraft) => void;
    /** The business default term; null = «Только по срокам услуг». */
    businessDays: number | null;
    error?: string | null;
}) {
    const { t } = useLanguage();
    const options: { mode: ReturnReminderMode; label: string }[] = [
        {
            mode: 'business',
            label: businessDays === null
                ? t('returnReminders.service.businessNone')
                : t('returnReminders.service.business', { days: businessDays }),
        },
        { mode: 'days', label: t('returnReminders.service.days') },
        { mode: 'off', label: t('returnReminders.service.off') },
    ];
    return (
        <Section title={t('returnReminders.service.title')} caption={t('returnReminders.service.hint')} testID="service-return-reminder">
            <Card variant="plain" padding="md" style={styles.group}>
                {options.map((option) => (
                    <RadioRow
                        key={option.mode}
                        label={option.label}
                        selected={value.mode === option.mode}
                        onSelect={() => onChange({ ...value, mode: option.mode })}
                        testID={`service-return-reminder-${option.mode}`}
                    />
                ))}
            </Card>
            {value.mode === 'days' ? (
                <View>
                    <FormField
                        label={t('returnReminders.service.daysLabel')}
                        value={value.daysText}
                        onChangeText={(text) => onChange({ ...value, daysText: text.replace(/[^0-9]/g, '') })}
                        keyboardType="number-pad"
                        maxLength={3}
                        placeholder="30"
                        error={error ?? undefined}
                        testID="service-return-reminder-days-input"
                    />
                </View>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    group: { paddingVertical: space.xs },
});
