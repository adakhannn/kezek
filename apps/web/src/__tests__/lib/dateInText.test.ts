import { scheduleFormEn, scheduleFormKy, scheduleFormRu } from '@/app/_components/i18n/dictionaries/scheduleForm';
import { formatScheduleDate } from '@/components/scheduling/scheduleDays';
import { formatBillingDate, formatBillingDay } from '@/lib/billing/billingFormat';
import { formatDateInText } from '@/lib/kyDateFormat';

// B-011: Russian Intl writes «1 февраля 2027 г.», so a sentence that ends with the date had two full stops.
const texts = { ru: scheduleFormRu, ky: scheduleFormKy, en: scheduleFormEn } as Record<string, Record<string, string>>;

test.each(['ru', 'ky', 'en'])('%s: a sentence with a date of another year ends with one full stop', (locale) => {
    for (const key of ['plannedEditing', 'plannedOverrides', 'weekSavedFrom', 'weekConfirmText']) {
        const text = texts[locale][`scheduleForm.${key}`].replaceAll('{date}', formatScheduleDate('2027-02-01', locale, '2026-12-16'));
        expect(text).toContain('2027');
        expect(text).not.toMatch(/\.\.|г\./);
    }
    for (const date of [formatBillingDate('2027-02-01T06:00:00Z', locale), formatBillingDay('2027-02-01', locale), formatDateInText(new Date('2027-02-01T06:00:00Z'), locale, { dateStyle: 'long' })]) {
        expect(date).toContain('2027');
        expect(date).not.toMatch(/\.$/);
    }
});

test('the date reads as in the app', () => {
    expect(formatScheduleDate('2027-02-01', 'ru', '2026-12-16')).toBe('1 февраля 2027');
    expect(formatScheduleDate('2026-12-20', 'ru', '2026-12-16')).toBe('20 декабря');
    expect(formatScheduleDate('2027-02-01', 'ky', '2026-12-16')).toBe('2027-ж., 1-февраль');
    expect(formatBillingDate('2027-02-01T06:00:00Z', 'ru', true)).toMatch(/^1 февраля 2027 г\. в 12:00$/);
});
