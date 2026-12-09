import { returnRemindersEn as mobileEn } from '../../../../../mobile/src/i18n/dictionaries/returnReminders.en';
import { returnRemindersKy as mobileKy } from '../../../../../mobile/src/i18n/dictionaries/returnReminders.ky';
import { returnRemindersRu as mobileRu } from '../../../../../mobile/src/i18n/dictionaries/returnReminders.ru';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { returnRemindersEn } from '@/app/_components/i18n/dictionaries/returnReminders.en';
import { returnRemindersKy } from '@/app/_components/i18n/dictionaries/returnReminders.ky';
import { returnRemindersRu } from '@/app/_components/i18n/dictionaries/returnReminders.ru';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

test('the same keys and texts as the app (returnReminders.*), in ru, ky and en (CONTRACT §6)', () => {
    expect(returnRemindersRu).toEqual(mobileRu);
    expect(returnRemindersKy).toEqual(mobileKy);
    expect(returnRemindersEn).toEqual(mobileEn);
});

test('registered in the site dictionaries of every locale, with every plural form', () => {
    const plurals = ['days', 'weeks', 'months'].flatMap((unit) => ['one', 'few', 'many'].map((form) => `returnReminders.period.${unit}.${form}`));
    for (const key of [...Object.keys(returnRemindersRu), ...plurals]) {
        for (const dictionary of [ru, ky, en] as Record<string, string>[]) {
            expect([key, Boolean(dictionary[key])]).toEqual([key, true]);
        }
    }
    expect([ru['returnReminders.ownerTitle'], en['returnReminders.ownerTitle']]).toEqual(['Напоминания о повторном визите', 'Return reminders']);
    for (const text of Object.values(returnRemindersEn)) expect(text).not.toMatch(/[а-яё]/i);
});
