import { holdDate } from '@/__tests__/helpers/heldDate';
import { openView } from '@/__tests__/helpers/returnReminderFixtures';
import {
    formatReturnPeriod,
    lastVisitLine,
    parseReturnDays,
    returnPeriodParts,
    returnReminderSentence,
} from '@/app/_components/returnReminders/returnRemindersView';
import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

const tFor = (dictionary: Record<string, string>) => (key: string) => dictionary[key] ?? key;
const T = { ru: tFor(ru as Record<string, string>), ky: tFor(ky as Record<string, string>), en: tFor(en as Record<string, string>) };

holdDate('2026-12-10T06:00:00Z');

test('period table: the server rule (days < 14, whole weeks ≤ 63, months from 60, else weeks)', () => {
    const days = [7, 13, 14, 21, 28, 30, 45, 60, 63, 90, 120, 365];
    expect(days.map((value) => formatReturnPeriod(value, 'ru', T.ru))).toEqual([
        '7 дней', '13 дней', '2 недели', '3 недели', '4 недели', '4 недели', '6 недель', '2 месяца', '9 недель', '3 месяца', '4 месяца', '12 месяцев',
    ]);
    expect(days.map((value) => formatReturnPeriod(value, 'ky', T.ky))).toEqual([
        '7 күн', '13 күн', '2 жума', '3 жума', '4 жума', '4 жума', '6 жума', '2 ай', '9 жума', '3 ай', '4 ай', '12 ай',
    ]);
    expect(days.map((value) => formatReturnPeriod(value, 'en', T.en))).toEqual([
        '7 days', '13 days', '2 weeks', '3 weeks', '4 weeks', '4 weeks', '6 weeks', '2 months', '9 weeks', '3 months', '4 months', '12 months',
    ]);
    expect(returnPeriodParts(1)).toEqual({ unit: 'days', count: 1 });
    expect(formatReturnPeriod(1, 'ru', T.ru)).toBe('1 день');
    expect(formatReturnPeriod(22, 'ru', T.ru)).toBe('3 недели');
});

test('the page sentence in three languages, the service in the reader’s language', () => {
    expect(returnReminderSentence(openView(), 'ru', T.ru)).toBe('Прошло 4 недели после «Стрижка» у мастера Азамат в Barber X. Записаться снова?');
    expect(returnReminderSentence(openView(), 'ky', T.ky)).toBe('Barber X: Азамат чебердеги «Чач кыркуу» кызматынан бери 4 жума өттү. Кайра жазыласызбы?');
    expect(returnReminderSentence(openView(), 'en', T.en)).toBe('It’s been 4 weeks since your Haircut with Азамат at Barber X. Book again?');
    // No Kyrgyz name → Russian; no service → the visit sentence.
    expect(returnReminderSentence(openView({ service: { nameRu: 'Стрижка', nameKy: null, nameEn: null } }), 'ky', T.ky)).toContain('«Стрижка»');
    expect(returnReminderSentence(openView({ service: null, elapsedDays: 60 }), 'ru', T.ru)).toBe('Прошло 2 месяца после визита к мастеру Азамат в Barber X. Записаться снова?');
});

test('last visit date in the business zone', () => {
    expect(lastVisitLine(openView({ lastVisitAt: '2026-11-12T20:30:00Z' }), 'ru', T.ru)).toBe('Последний визит 13 нояб.');
    expect(lastVisitLine(openView({ lastVisitAt: '2026-11-12T20:30:00Z' }), 'en', T.en)).toBe('Last visit Nov 13');
    // A visit of another year says which one.
    jest.setSystemTime(new Date('2027-01-05T06:00:00Z'));
    expect(lastVisitLine(openView({ lastVisitAt: '2026-11-12T20:30:00Z' }), 'ru', T.ru)).toBe('Последний визит 13 нояб. 2026');
});

test('owner day field: empty → null, 7..365 whole days, else invalid', () => {
    expect(parseReturnDays('')).toBeNull();
    expect(parseReturnDays('  ')).toBeNull();
    expect(parseReturnDays('30')).toBe(30);
    expect(parseReturnDays(' 7 ')).toBe(7);
    expect(parseReturnDays('365')).toBe(365);
    expect(['6', '366', '1.5', '-10', 'abc'].map(parseReturnDays)).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'invalid']);
});
