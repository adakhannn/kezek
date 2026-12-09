import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { returnRemindersEn } from '@/app/_components/i18n/dictionaries/returnReminders.en';
import { returnRemindersKy } from '@/app/_components/i18n/dictionaries/returnReminders.ky';
import { returnRemindersRu } from '@/app/_components/i18n/dictionaries/returnReminders.ru';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

/** The keys of return reminders CONTRACT §6 (the app has the same ones). */
const CONTRACT_KEYS = [
    'returnReminders.ownerTitle', 'returnReminders.enabled', 'returnReminders.defaultDays', 'returnReminders.defaultEmpty',
    'returnReminders.stats', 'returnReminders.service.title', 'returnReminders.service.business', 'returnReminders.service.businessNone',
    'returnReminders.service.days', 'returnReminders.service.off', 'returnReminders.profileToggle', 'returnReminders.page.book',
    'returnReminders.page.stop', 'returnReminders.page.stopBusiness', 'returnReminders.page.stopAll', 'returnReminders.page.stopped',
    'returnReminders.page.invalid', 'returnReminders.page.lastVisit',
];

test('every contract key and every plural form in ru, ky and en, registered in the site dictionaries', () => {
    const plurals = ['days', 'weeks', 'months'].flatMap((unit) => ['one', 'few', 'many'].map((form) => `returnReminders.period.${unit}.${form}`));
    for (const key of [...CONTRACT_KEYS, ...plurals]) {
        for (const dictionary of [returnRemindersRu, returnRemindersKy, returnRemindersEn, ru, ky, en] as Record<string, string>[]) {
            expect([key, Boolean(dictionary[key])]).toEqual([key, true]);
        }
    }
    expect(ru['returnReminders.ownerTitle']).toBe('Напоминания о повторном визите');
    expect(ky['returnReminders.ownerTitle']).toBe('Кайра келүү эскертмелери');
    expect(en['returnReminders.ownerTitle']).toBe('Return reminders');
});

test('Kyrgyz and English are translations, not Russian copies', () => {
    for (const [key, text] of Object.entries(returnRemindersKy)) {
        expect([key, text]).not.toEqual([key, (returnRemindersRu as Record<string, string>)[key]]);
    }
    for (const text of Object.values(returnRemindersEn)) {
        expect(text).not.toMatch(/[а-яё]/i);
    }
});
