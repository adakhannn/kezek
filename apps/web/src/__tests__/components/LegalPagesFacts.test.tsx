/** @jest-environment jsdom */
// The live legal pages say what the code does (docs/legal/PRIVACY_DRAFT.md, TERMS_DRAFT.md):
// a fixed update date, no SMS, no analytics cookies, deletion after 7 days by a daily job.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { render } from '@testing-library/react';

import { formatLegalUpdatedAt, PRIVACY_UPDATED_AT } from '@/app/_components/i18n/legal';
import { copiesOfCookies } from '@/lib/keptCookies';
import DataDeletionPage from '@/app/data-deletion/page';
import PrivacyPage from '@/app/privacy/page';
import TermsPage from '@/app/terms/page';

let mockLocale: 'ru' | 'ky' | 'en' = 'ru';
jest.mock('@/app/_components/i18n/server', () => ({
    getServerLocale: async () => mockLocale,
}));

const locales = ['ru', 'ky', 'en'] as const;
const pages = [
    ['privacy', PrivacyPage],
    ['terms', TermsPage],
    ['data-deletion', DataDeletionPage],
] as const;

async function textOf(Page: () => Promise<React.ReactElement>, locale: (typeof locales)[number]) {
    mockLocale = locale;
    const { container, unmount } = render(await Page());
    const text = container.textContent ?? '';
    unmount();
    return text;
}

describe('legal pages state the facts of the code', () => {
    afterEach(() => {
        mockLocale = 'ru';
        jest.useRealTimers();
    });

    test.each([
        ['ru', '1 января 2027'],
        ['ky', '2027-ж., 1-январь'],
        ['en', 'January 1, 2027'],
    ] as const)('%s: the update date is the fixed date in the owner style', (locale, expected) => {
        expect(formatLegalUpdatedAt(locale)).toBe(expected);
    });

    // All three were brought in line with the code on 29 December 2026 (docs/BUGS.md B-107); how long data is kept: 30 December (DATA_RETENTION.md);
    // what the browser remembers of a signed-in person (docs/OPERATIONS.md, W-007), who is written to in WhatsApp and how many bookings one makes online: 31 December.
    // The terms: a message about a booking comes once, 1 January 2027; the policy names the services of the new map since the same day (docs/MAP.md).
    const dates = {
        privacy: ['1 января 2027', 'January 1, 2027', '2027-ж., 1-январь'],
        terms: ['1 января 2027', 'January 1, 2027', '2027-ж., 1-январь'],
        'data-deletion': ['30 декабря 2026', 'December 30, 2026', '2026-ж., 30-декабрь'],
    } as const;

    it('the privacy date is formatted in the owner style', () => {
        expect(formatLegalUpdatedAt('ru', PRIVACY_UPDATED_AT)).toBe('1 января 2027');
        expect(formatLegalUpdatedAt('ky', PRIVACY_UPDATED_AT)).toBe('2027-ж., 1-январь');
        expect(formatLegalUpdatedAt('en', PRIVACY_UPDATED_AT)).toBe('January 1, 2027');
    });

    it.each(locales)('%s: privacy names every cookie that a page keeps in the browser, and that each has a copy', async (locale) => {
        const text = await textOf(PrivacyPage, locale);
        const jar: Record<string, string> = { kezek_lang: 'ky', kezek_audience: 'all', kezek_viewer: 'x', kezek_guest_visit: '3f0c1d5e-0000-4000-8000-00000000000a~9999999999', kezek_visit_ahead: 'x~9999999999' };
        const copies = copiesOfCookies((name) => jar[name], true).map(({ name }) => name);
        expect(copies).toHaveLength(Object.keys(jar).length);
        for (const name of copies) expect(text).toContain(name.replace(/_kept$/, ''));
        expect(text).toContain('_kept');
    });

    it.each(pages)('%s shows the fixed update date, not the day it is opened', async (name, Page) => {
        jest.useFakeTimers({ now: new Date('2028-03-15T09:00:00Z') });
        const [ruDate, enDate, kyDate] = dates[name];
        const ru = await textOf(Page, 'ru');
        expect(ru).toContain(`Последнее обновление: ${ruDate}`);
        expect(ru).not.toContain('2028');
        expect(await textOf(Page, 'en')).toContain(`Last updated: ${enDate}`);
        expect(await textOf(Page, 'ky')).toContain(`Акыркы жаңыртуу: ${kyDate}`);
    });

    it.each(locales)('%s: privacy names every processor, where it is, and the cross-border transfer', async (locale) => {
        const text = await textOf(PrivacyPage, locale);
        for (const name of ['Supabase', 'Vercel', 'Anthropic', 'Meta', 'WhatsApp Business Platform', 'Resend', 'Expo', 'Sentry', 'Upstash', 'Telegram', 'ElevenLabs', 'Cloudflare', 'GitHub']) {
            expect(text).toContain(name);
        }
        expect(text).toMatch(/Цифрового кодекса|Санариптик кодексинин|Digital Code/);
        expect(text).toMatch(/Швеци|Швецияда|Sweden/);
    });

    // The numbers are those of the database: the check compares them with the last migration that sets each.
    it.each([
        ['ru', 'С аккаунтом: до 5 будущих в одном бизнесе и до 10 новых в день. Без аккаунта: до 2 будущих в одном бизнесе и до 3 новых в день на один номер', 'В WhatsApp пишем, только если у вас нет ни приложения, ни Telegram'],
        ['ky', 'Аккаунт менен: бир бизнеске алдыда турган 5 жазылууга чейин жана күнүнө 10 жаңы жазылууга чейин. Аккаунтсуз: бир телефон номерине бир бизнеске алдыда турган 2 жазылууга чейин жана күнүнө 3 жаңы жазылууга чейин', 'сизде тиркеме да, Telegram да жок болсо гана жазабыз'],
        ['en', 'With an account: up to 5 upcoming ones with one business and up to 10 new ones a day. Without an account: up to 2 upcoming ones with one business and up to 3 new ones a day for one phone number', 'We write in WhatsApp only if you have neither the app nor Telegram'],
    ] as const)('%s: the terms name the limits of online bookings and who is written to in WhatsApp', async (locale, limits, whatsApp) => {
        const text = await textOf(TermsPage, locale);
        expect(text).toContain(limits);
        expect(text).toContain(whatsApp);
        const definitions = readFileSync(path.join(__dirname, '../../../../../supabase/generated/function-definitions.sql'), 'utf8');
        const body = (name: string) => definitions.slice(definitions.indexOf(`FUNCTION public.${name}(`)).split('$function$')[1];
        expect(body('assert_client_booking_limits')).toMatch(/>= 5[\s\S]+CLIENT_BUSINESS_LIMIT[\s\S]+>= 10[\s\S]+CLIENT_DAILY_LIMIT/);
        expect(body('assert_guest_booking_limits')).toMatch(/>= 2[\s\S]+GUEST_PHONE_BUSINESS_LIMIT[\s\S]+>= 3[\s\S]+GUEST_PHONE_DAILY_LIMIT/);
    });

    // docs/BUGS.md B-107: what the pages said and the code did not.
    it.each([
        ['ru', {
            says: [
                'её видят владелец и администраторы этого бизнеса', 'комментарий к оценке видит только владелец', 'видит ваше имя',
                'фразу для поиска на главной', 'Поиску на главной — ваша фраза', 'Его получает бизнес, к которому вы записываетесь',
                'идентификатор вашего чата с ботом', 'хранится она в зашифрованном виде 30 дней', '(женщинам, мужчинам или всем)', 'избранные места',
                'выгрузить список своих клиентов',
            ],
            never: /руководител|города Ош|получает только бизнес|\(женщинам или мужчинам\)|в США и России,/,
        }],
        ['ky', {
            says: [
                'ошол бизнестин ээси жана администраторлору көрөт', 'комментарийиңизди ээси гана көрөт', 'атыңызды көрөт',
                'башкы беттеги издөө сүйлөмүн', 'Башкы беттеги издөөгө — сиздин сүйлөмүңүз', 'сиз жазылган бизнес алат',
                'чатыңыздын идентификатору', 'шифрленген түрдө 30 күн сакталат', '(аялдарга, эркектерге же баарына)', 'тандалган жайлар',
                'кардарларынын тизмесин',
            ],
            never: /жетекчи|Ош шаар|бизнес гана алат|\(аялдарга же эркектерге\)|АКШда жана Россияда/,
        }],
        ['en', {
            says: [
                'its owner and administrators see it', 'only the owner sees the comment you add to it', 'see your name',
                'a phrase for the search on the home page', 'For the search on the home page: your phrase', 'The business you book with gets it',
                'the identifier of your chat with the bot', 'kept encrypted for 30 days', '(women, men or everyone)', 'favorite places',
                'export the list of their clients',
            ],
            never: /managers|city of Osh|Only the business you book with gets|\(women or men\)|the USA and Russia,/,
        }],
    ] as const)('%s: privacy says who sees what, as the code does', async (locale, { says, never }) => {
        const text = await textOf(PrivacyPage, locale);
        for (const words of says) expect(text).toContain(words);
        expect(text).not.toMatch(never);
    });

    // The numbers are those of the daily job: dataRetentionCronService.test.ts keeps the two together.
    it.each([
        ['ru', ['7. Сколько хранятся данные', '3 года не входили', '7 лет после визита', 'Место в живой очереди — такая же запись', 'переписка о записи в WhatsApp и Telegram — до 30 дней', 'идентификатор этого чата — 30 дней после визита', 'Прежние тексты в журнале изменений — 1 год', '1 год после решения или последнего изменения заявки', 'журнал смен и кассы мастеров — 1 год, шаги записи на сайте — 400 дней', 'Вход, которым не пользовались год, закрывается сам', 'зашифрованной 30 дней', 'мы удаляем не позже чем через год', '8. Права пользователей', '11. Контакты']],
        ['ky', ['7. Маалымат канча убакыт сакталат', '3 жыл кирбесеңиз', 'баруудан кийин 7 жыл', 'Тирүү кезектеги орун да жазылуу катары сакталат', 'Telegram’дагы кат алышуу — 30 күнгө чейин', 'ошол чаттын идентификатору — баруудан кийин 30 күн', 'мурунку тексттер — 1 жыл', 'чечимден же арыздын акыркы өзгөрүшүнөн кийин 1 жыл', 'кассасынын журналы — 1 жыл, сайттагы жазылуу кадамдары — 400 күн', 'Бир жыл колдонулбаган кирүү өзү жабылат', 'бир жылдан кечиктирбей өчүрөбүз', '8. Колдонуучулардын укуктары', '11. Байланыш']],
        ['en', ['7. How long data is kept', 'for 3 years', '7 years after the visit', 'A place in the live queue is a booking too', 'in WhatsApp and Telegram, up to 30 days', 'the identifier of that chat, 30 days after the visit', 'Earlier texts in the change log, 1 year', '1 year after the decision or the last change of the application', 'staff shifts and cash, 1 year; booking steps on the website, 400 days', 'nobody has used for a year closes by itself', 'is deleted within a year', '8. User rights', '11. Contacts']],
    ] as const)('%s: privacy says how long each kind of data is kept', async (locale, words) => {
        const text = await textOf(PrivacyPage, locale);
        for (const word of words) expect(text).toContain(word);
        // Every section has its own number, in order.
        const { container, unmount } = render(await PrivacyPage());
        const numbers = [...container.querySelectorAll('h2')].map((h) => Number.parseInt(h.textContent ?? '', 10)).filter((n) => !Number.isNaN(n));
        unmount();
        expect(numbers).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
    });

    it.each(pages)('%s promises no SMS, no feedback form and no analytics companies', async (_name, Page) => {
        for (const locale of locales) {
            const text = await textOf(Page, locale);
            expect(text).not.toMatch(/SMS|СМС/i);
            expect(text).not.toMatch(/форм[аыу] обратной связи|кайтарым байланыш формас|feedback form/i);
            expect(text).not.toMatch(/Аналитические cookies|Функциональные cookies|Аналитикалык cookies —|Функционалдык cookies|Analytics cookies —|Functional cookies/);
            expect(text).not.toMatch(/услуги аналитики|аналитика жана Сервистин сапатын|provide analytics/i);
            expect(text).not.toMatch(/Опасная зона|Коркунучтуу аймак|Danger zone/);
        }
    });

    it('privacy lists only the necessary cookies the site sets and the real notification channels', async () => {
        const ru = await textOf(PrivacyPage, 'ru');
        expect(ru).toContain('Сервис использует только необходимые cookies. Аналитических и рекламных cookies нет.');
        expect(ru).toContain('kezek_lang');
        expect(ru).toContain('по e-mail, в Telegram, WhatsApp и push-уведомлениями');
        // the client's wish for a booking (20261231760000): what is kept and who reads it
        expect(ru).toContain('пожелание к записи, если вы его написали');
        expect(ru).toContain('статус, пожелание и последние цифры телефона');
        const en = await textOf(PrivacyPage, 'en');
        expect(en).toContain('There are no analytics or advertising cookies.');
        expect(en).toContain('your request for the booking, if you write one');
    });

    it('data deletion explains the 7 days, the daily job, what stays and what blocks it', async () => {
        const ru = await textOf(DataDeletionPage, 'ru');
        expect(ru).toContain('Удаление выполняется автоматически через 7 дней после запроса.');
        expect(ru).toContain('7 дней запрос можно отменить там же, в разделе «Удаление аккаунта»');
        expect(ru).toContain('затем аккаунт удаляется автоматически ежедневной задачей; отдельного уведомления о завершении удаления нет');
        expect(ru).toContain('вместо имени указывается «Удалённый пользователь», а телефон, e-mail и пожелания к записям стираются');
        // The packages are the business's record of paid visits: the link to the account goes, they do not (client_visit_packages.client_id).
        expect(ru).toContain('пакеты визитов остаются у бизнеса с вашим именем на момент покупки');
        expect(ru).toContain('потом вы не увидите этот пакет в Kelchi');
        expect(ru).toContain('все ваши отзывы и заметки, которые вели о вас бизнесы, удаляются');
        // private.forget_account: the shift lines of the account's own visits; a line without a booking waits for its seven years.
        expect(ru).toContain('Имя исчезает и из смен, где учтены эти визиты');
        expect(ru).toContain('которое мастер внёс без записи из вашего аккаунта');
        // finance_operation_logs keeps what was typed into a shift for its year.
        expect(ru).toContain('В журнале смен и кассы внесённое имя хранится до года');
        expect(ru).not.toContain('удаляются вместе с аккаунтом');
        expect(ru).toContain('вы владелец бизнеса');
        expect(ru).toContain('у вас есть будущие записи');
        expect(ru).toContain('Google, Яндекс, Telegram или WhatsApp, в приложении на iPhone — также Apple');
        expect(ru).not.toMatch(/30 дней|3 рабочих дней|Удаление отдельных бронирований/);

        const en = await textOf(DataDeletionPage, 'en');
        expect(en).toContain('Deletion runs automatically 7 days after your request.');
        expect(en).toContain('then the account is deleted automatically by a daily job; there is no separate notice when deletion is complete');
        expect(en).toContain('visit packages stay with the business under your name at the time of purchase');
        expect(en).not.toContain('deleted with the account');
        expect(en).not.toMatch(/30 days|3 business days/);

        const ky = await textOf(DataDeletionPage, 'ky');
        expect(ky).toContain('Өчүрүү суроодон 7 күн өткөндөн кийин автоматтык түрдө аткарылат.');
        expect(ky).toContain('баруу пакеттери бизнесте сатып алган учурдагы атыңыз менен калат');
        expect(ky).not.toContain('аккаунт менен кошо өчүрүлөт');
        expect(ky).not.toMatch(/30 күн|3 жумуш күн/);
    });

    it('terms: real sign-in methods, cancellation rules, no payments, every service that works by time', async () => {
        const ru = await textOf(TermsPage, 'ru');
        expect(ru).toContain('Войти в Сервис можно через Google, Яндекс, Telegram или WhatsApp, в приложении на iPhone — также через Apple.');
        expect(ru).toContain('Свою запись вы можете отменить до начала визита.');
        expect(ru).toContain('После начала визита изменить запись может только бизнес.');
        expect(ru).toContain('Оплаты через Kelchi нет');
        expect(ru).toContain('в салоны красоты, барбершопы, на массаж и в другие места, где обслуживают по времени');
        expect(ru).not.toContain('города Ош');
        expect(ru).not.toContain('других регионов');
        expect(ru).not.toContain('только в соответствии с правилами выбранного бизнеса');
        const en = await textOf(TermsPage, 'en');
        expect(en).toContain('There are no payments through Kelchi');
        expect(en).not.toMatch(/other regions|city of Osh/);
        expect(await textOf(TermsPage, 'ky')).not.toMatch(/башка аймактардагы|Ош шаарындагы/);
    });
});
