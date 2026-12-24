/**
 * Plural forms without Intl (i18n/plural.ts) and the counted texts of the three dictionaries.
 */
import { createTranslate, pluralForm, translatePlural, type MobileI18nKey, type PluralKey, type Translate } from '../../i18n';
import { en } from '../../i18n/dictionaries/en';
import { ky } from '../../i18n/dictionaries/ky';
import { ru } from '../../i18n/dictionaries/ru';

const FORMS = ['one', 'few', 'many'] as const;
const COUNTS = [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112, 122];

describe('plural forms', () => {
    test('Russian: one for 1, 21, 101; few for 2–4, 22, 122; many for 0, 5–20, 25, 111–114', () => {
        expect(COUNTS.map((count) => [count, pluralForm(count, 'ru')])).toEqual([
            [0, 'many'], [1, 'one'], [2, 'few'], [4, 'few'], [5, 'many'], [11, 'many'], [12, 'many'], [14, 'many'],
            [21, 'one'], [22, 'few'], [25, 'many'], [101, 'one'], [111, 'many'], [112, 'many'], [122, 'few'],
        ]);
    });

    test('English: one only for exactly 1, many otherwise', () => {
        expect(COUNTS.filter((count) => pluralForm(count, 'en') === 'one')).toEqual([1]);
        expect(new Set(COUNTS.filter((count) => count !== 1).map((count) => pluralForm(count, 'en')))).toEqual(new Set(['many']));
    });

    test('Kyrgyz: a noun does not change after a number, so one form for every count', () => {
        expect(new Set(COUNTS.map((count) => pluralForm(count, 'ky')))).toEqual(new Set(['one']));
    });

    test('every counted text has its three forms with {count}; ky repeats one text, en .few repeats .many', () => {
        const bases = [...new Set(
            Object.keys(ru).filter((key) => /\.(one|few|many)$/.test(key)).map((key) => key.replace(/\.(one|few|many)$/, '')),
        )].sort();
        expect(bases).toEqual([
            'billing.count.messages',
            'billing.count.questions',
            'billing.current.trialDaysLeft',
            'booking.duration.minutesLong',
            'booking.time.dayFree',
            'booking.time.freeCount',
            'cabinet.signOut.pending.message',
            'catalog.branches.new.limit.description',
            'catalog.branches.promotions.usageCount',
            'clientCard.deleteData.count.bookings',
            'clientCard.deleteData.count.notes',
            'clientCard.deleteData.count.queue',
            'clientCard.deleteData.count.reviews',
            'clientCard.visits',
            'common.days',
            'discovery.salon.serviceCount',
            'favorites.count',
            'favorites.owner.count',
            'manageStaff.clientCount',
            'manageStaff.shiftCount',
            'manageSupplies.carryCount',
            'manageSupplies.finishedCarried',
            'ops.packages.bindingBranchCount',
            'ops.packages.visitCount',
            'queue.client.ahead',
            'queue.client.booked',
            'queue.client.option.atAhead',
            'queue.peopleWaiting',
            'queue.shiftClose.booked',
            'queue.shiftClose.message',
            'ratings.reviews',
            'returnReminders.period.days',
            'returnReminders.period.months',
            'returnReminders.period.weeks',
            'staff.shiftQuick.operationsQueued',
            'staff.shifts.clientsCount',
            'staffDaysOff.bookings',
            'supplies.items',
            'supplies.queue.pending',
            'supplies.requesters',
        ]);
        for (const base of bases) {
            const keys = FORMS.map((form) => `${base}.${form}` as MobileI18nKey);
            for (const dictionary of [ru, ky, en]) {
                for (const key of keys) expect([key, dictionary[key]]).toEqual([key, expect.stringContaining('{count}')]);
            }
            expect([base, new Set(keys.map((key) => ky[key])).size]).toEqual([base, 1]);
            expect(en[`${base}.few` as MobileI18nKey]).toBe(en[`${base}.many` as MobileI18nKey]);
        }
    });

    test('the counted staff and booking texts agree with the number in each language', () => {
        const [tRu, tKy, tEn] = (['ru', 'ky', 'en'] as const).map(createTranslate);
        const counted = (t: Translate, key: PluralKey, counts: number[]) => counts.map((count) => translatePlural(t, key, count));

        expect(counted(tRu, 'staff.shifts.clientsCount', [1, 3, 5, 21])).toEqual(['1 клиент', '3 клиента', '5 клиентов', '21 клиент']);
        expect(counted(tEn, 'staff.shifts.clientsCount', [1, 2, 21])).toEqual(['1 client', '2 clients', '21 clients']);
        expect(counted(tKy, 'staff.shifts.clientsCount', [1, 5])).toEqual(['1 кардар', '5 кардар']);

        // Rating windows ("за 21 день", "за 30 дней"), promotion uses and the branch limit.
        expect(counted(tRu, 'common.days', [1, 2, 21, 30])).toEqual(['1 день', '2 дня', '21 день', '30 дней']);
        expect(counted(tEn, 'common.days', [1, 30])).toEqual(['1 day', '30 days']);
        expect(counted(tRu, 'catalog.branches.promotions.usageCount', [1, 2, 5])).toEqual(['Использовано: 1 раз', 'Использовано: 2 раза', 'Использовано: 5 раз']);
        expect(counted(tRu, 'catalog.branches.new.limit.description', [1, 3]).map((text) => text.split('.')[0]))
            .toEqual(['Для бизнеса разрешено до 1 филиала', 'Для бизнеса разрешено до 3 филиалов']);

        expect(counted(tRu, 'staff.shiftQuick.operationsQueued', [1, 2, 5])).toEqual([
            '1 изменение ждёт отправки',
            '2 изменения ждут отправки',
            '5 изменений ждут отправки',
        ]);
        expect(counted(tEn, 'staff.shiftQuick.operationsQueued', [1, 4])).toEqual(['1 change waiting to be sent', '4 changes waiting to be sent']);
        expect(counted(tKy, 'staff.shiftQuick.operationsQueued', [3])).toEqual(['3 өзгөрүү жөнөтүүнү күтүүдө']);

        expect(counted(tRu, 'booking.duration.minutesLong', [1, 3, 30])).toEqual(['1 минута', '3 минуты', '30 минут']);
        expect(counted(tEn, 'booking.duration.minutesLong', [1, 45])).toEqual(['1 minute', '45 minutes']);
        expect(counted(tKy, 'booking.duration.minutesLong', [45])).toEqual(['45 мүнөт']);

        // «Время» (direction C §3.6): the count next to the day heading.
        expect(counted(tRu, 'booking.time.freeCount', [1, 3, 12, 21])).toEqual(['1 вариант', '3 варианта', '12 вариантов', '21 вариант']);
        expect(counted(tKy, 'booking.time.freeCount', [12])).toEqual(['12 бош убакыт']);
        expect(counted(tEn, 'booking.time.freeCount', [1, 12])).toEqual(['1 free time', '12 free times']);

        // The live queue: the master's line and the shift close warning (docs/WALK_IN_QUEUE.md §4.8).
        expect(counted(tRu, 'queue.peopleWaiting', [1, 2, 5, 21])).toEqual(['Ждёт 1 человек', 'Ждут 2 человека', 'Ждут 5 человек', 'Ждёт 21 человек']);
        expect(counted(tEn, 'queue.peopleWaiting', [1, 3])).toEqual(['1 person waiting', '3 people waiting']);
        expect(counted(tRu, 'queue.shiftClose.message', [1, 2, 5])).toEqual([
            'В очереди 1 человек: с закрытием смены его место отменится.',
            'В очереди 2 человека: с закрытием смены их места отменятся.',
            'В очереди 5 человек: с закрытием смены их места отменятся.',
        ]);
        expect(counted(tRu, 'queue.client.booked', [1, 2, 5])).toEqual(['До вас ещё 1 запись на время', 'До вас ещё 2 записи на время', 'До вас ещё 5 записей на время']);
        expect(counted(tKy, 'queue.shiftClose.message', [2])[0]).toContain('Кезекте 2 киши');
    });
});
