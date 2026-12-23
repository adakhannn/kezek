/**
 * The weekly digest letter (docs/digest/WEEKLY_DIGEST.md): ru / ky / en from the dictionaries, arrows and percentages,
 * escaped names, the Reports link, the unsubscribe link, the plan line instead of locked money, the push text.
 */
import { digest } from './fixtures';

import { buildWeeklyDigestLetter, formatBookedTime, formatChange, formatDigestMoney, formatWeekRange } from '@/lib/weeklyDigest/weeklyDigestEmail';

const params = { business: 'Barber <X>', origin: 'https://kezek.vercel.app', unsubscribeUrl: `https://kezek.vercel.app/weekly-digest/unsubscribe/${'a'.repeat(43)}` };

describe('weekly digest letter', () => {
    test('Russian: subject, numbers with arrows, names, next week, advice marked as AI, links', () => {
        const letter = buildWeeklyDigestLetter(digest, { ...params, locale: 'ru' });
        expect(letter.subject).toBe('Итоги недели 7–13.12.2026: Barber <X>');
        expect(letter.text).toContain('Выручка: 15 400 сом ↑ 10% (за неделю до этого: 14 000 сом)');
        expect(letter.text).toContain('Визиты: 22 ↓ 12% (за неделю до этого: 25)');
        expect(letter.text).toContain('Записи: 30 → 0% (за неделю до этого: 30)');
        // 0 → 2: no percentage and no bare dash, only the previous week's 0.
        expect(letter.text).toContain('Не пришли: 2 (за неделю до этого: 0)');
        expect(letter.text).not.toContain('на прошлой неделе');
        expect(letter.html).toContain('за неделю до этого: 14 000 сом');
        expect(letter.html).not.toMatch(/>—</);
        expect(letter.text).toContain('- Айгуль Б. — визитов: 6, последний 20.10');
        expect(letter.text).toContain('Всего постоянных клиентов, которые давно не были: 5.');
        expect(letter.text).toContain('Записей: 18, занято 21 ч 30 мин.');
        expect(letter.text).toContain('- Азамат: записей 12, 15 ч (занято плотно)');
        expect(letter.text).toContain('- Мира: записей 0, 0 мин (есть свободное время)');
        expect(letter.text).toContain('Совет: Мира свободна на неделе');
        expect(letter.text).toContain('Совет написал ИИ по цифрам выше.');
        expect(letter.text).toContain('Открыть отчёты: https://kezek.vercel.app/dashboard/analytics');
        expect(letter.text).toContain(`Отписаться от итогов недели: ${params.unsubscribeUrl}`);
        expect(letter.html).toContain('Barber &lt;X&gt;');
        expect(letter.html).not.toContain('Barber <X>');
        expect(letter.html).toContain(`href="${params.unsubscribeUrl}"`);
        expect(letter.pushTitle).toBe('Итоги недели');
        // A lock screen: no money, no client names.
        expect(letter.pushBody).toBe('Barber <X>: итоги недели готовы, записей за неделю — 30.');
        expect(letter.pushBody).not.toMatch(/сом|Айгуль/);
    });

    test('a week without finance names the days and shows no turnover and no plan line', () => {
        const letter = buildWeeklyDigestLetter({ ...digest, money: { locked: true, required_plan: null },
            finance_off: { off_now: true, whole: false, periods: [{ from: '2026-12-09', to: null, visits: 12, package_visits: 0, package_amount: 0 }] } }, { ...params, locale: 'ru' });
        expect(letter.text).toMatch(/С 0?9[^ ]* ?.*раздел «Финансы» выключен\. Визитов без сумм: 12\./);
        expect(letter.text).not.toMatch(/Выручка:|тариф/);
        expect(letter.text).toContain('Записи: 30');
    });

    test('Kyrgyz and English come from their dictionaries', () => {
        const ky = buildWeeklyDigestLetter(digest, { ...params, locale: 'ky' });
        expect(ky.subject).toBe('Жуманын жыйынтыгы 7–13.12.2026: Barber <X>');
        expect(ky.text).toContain('Түшкөн акча: 15 400 сом ↑ 10% (андан мурунку жумада: 14 000 сом)');
        expect(ky.text).toContain('Кеңеш: ');
        const en = buildWeeklyDigestLetter(digest, { ...params, locale: 'en' });
        expect(en.subject).toBe('Weekly summary 7–13.12.2026: Barber <X>');
        expect(en.text).toContain('Revenue: 15,400 som ↑ 10% (the week before: 14,000 som)');
        expect(en.text).toContain('No-shows: 2 (the week before: 0)');
        expect(en.text).toContain('- Азамат: 12 bookings, 15 h (fully booked)');
        expect(en.text).toContain('Unsubscribe from the weekly summary');
        for (const letter of [ky, en]) expect(letter.text).not.toMatch(/Выручка|Итоги недели/);
    });

    test('locked money names the plan; no advice and no unsubscribe link leave their blocks out', () => {
        const locked = { ...digest, advice: null, money: { locked: true as const, required_plan: { code: 'salon', name_ru: 'Салон', name_ky: null, name_en: 'Salon' } } };
        const ru = buildWeeklyDigestLetter(locked, { ...params, locale: 'ru', unsubscribeUrl: null });
        expect(ru.text).toContain('Выручка и визиты — в тарифе «Салон» и выше.');
        expect(ru.text).not.toContain('Выручка:');
        expect(ru.text).not.toContain('Совет');
        expect(ru.text).not.toContain('Отписаться');
        expect(ru.pushBody).toBe('Barber <X>: итоги недели готовы, записей за неделю — 30.');
        expect(buildWeeklyDigestLetter(locked, { ...params, locale: 'en' }).text).toContain('in the Salon plan and above');
    });

    test('locked overdue regulars and per-master load name their plans; the next-week total stays', () => {
        const locked = { ...digest, advice: null,
            lapsed: { locked: true as const, required_plan: { code: 'salon', name_ru: 'Салон', name_ky: null, name_en: 'Salon' } },
            upcoming: { ...digest.upcoming, staff: { locked: true as const, required_plan: null } } };
        const ru = buildWeeklyDigestLetter(locked, { ...params, locale: 'ru' });
        expect(ru.text).toContain('Постоянные клиенты, которые давно не приходили, — в тарифе «Салон» и выше.');
        expect(ru.text).toContain('Загрузка по мастерам — в тарифах с аналитикой по мастерам.');
        expect(ru.text).not.toMatch(/Айгуль|Азамат|Нурбек|Мира/);
        expect(ru.html).not.toMatch(/Айгуль|Азамат/);
        expect(ru.text).toContain('18');
        const en = buildWeeklyDigestLetter(locked, { ...params, locale: 'en' });
        expect(en.text).toContain('Regular clients not seen for a while are in the Salon plan and above.');
        expect(en.pushBody).toBe('Barber <X>: your weekly summary is ready, 30 bookings last week.');
        expect(buildWeeklyDigestLetter(locked, { ...params, locale: 'ky' }).text).toContain('Чеберлер боюнча жүктөм — чеберлер боюнча аналитикасы бар тарифтерде.');
    });

    test('names emptied by the retention keep the count without «никого»', () => {
        const emptied = { ...digest, lapsed: { locked: false as const, total: 5, clients: [] } };
        const ru = buildWeeklyDigestLetter(emptied, { ...params, locale: 'ru' });
        expect(ru.text).toContain('Всего постоянных клиентов, которые давно не были: 5.');
        expect(ru.text).not.toContain('Айгуль');
    });

    test('formatting helpers', () => {
        expect(formatChange(null)).toBe('');
        expect(formatChange(-5)).toBe('↓ 5%');
        expect(formatWeekRange('2026-11-30', '2026-12-06')).toBe('30.11–06.12.2026');
        expect(formatWeekRange('2026-12-28', '2027-01-03')).toBe('28.12.2026–03.01.2027');
        expect(formatBookedTime(45, 'ky')).toBe('45 мүн');
        expect(formatDigestMoney(1234567.4, 'ru')).toBe('1 234 567 сом');
    });
});

test('«Отчёты» switched off by the owner: no link to them, the rest of the letter stays (docs/BUSINESS_SECTIONS.md)', () => {
    const letter = buildWeeklyDigestLetter(digest, { ...params, locale: 'ru', reportsVisible: false });
    expect(letter.text).not.toContain('/dashboard/analytics');
    expect(letter.html).not.toContain('/dashboard/analytics');
    expect(letter.text).toContain('Визиты: 22');
    expect(letter.html).toContain(params.unsubscribeUrl);
});
