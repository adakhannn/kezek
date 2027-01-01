/**
 * The made-up salon whose screens are shown on «Для бизнеса» and in the guides, and the camera that takes them
 * (for-business-shots.spec.ts, help-shots.spec.ts). It is written to the local stack for the run and deleted after it.
 * Phone numbers are masked on the page before the picture: any number that looks real may belong to somebody.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { createSessionCookies } from './authHelpers';
import { expect, waitForHydration, type Browser, type Locator, type Page } from './fixtures';
import { businessDate, publishedWeek } from './flows';
import { getBaseUrl, readRequiredEnv } from './testEnv';

/** Called inside a run: Playwright reads these files also where there is no local stack. */
export const connect = (): SupabaseClient => createClient(
    process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL'), readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } },
);

export const LOCALES = ['ru', 'ky', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** The width of the phone; a picture is as high as the page that shows it wants. */
const WIDTH = 390;
const TALL = 1500;

/** People of the made-up salon. An English reader gets them in Latin letters, as the masters' names are shown anyway. */
const LATIN: Record<string, string> = {
    Айжан: 'Aizhan', Айгуль: 'Aigul', Нурай: 'Nurai', Бакыт: 'Bakyt', 'Бегимай Т.': 'Begimai T.', 'Жылдыз А.': 'Zhyldyz A.', 'Алина М.': 'Alina M.',
    'Салтанат К.': 'Saltanat K.', 'Нургуль О.': 'Nurgul O.', 'Диана В.': 'Diana V.', 'Асель Ж.': 'Asel Zh.', 'Азамат К.': 'Azamat K.', 'Эмир С.': 'Emir S.',
    'Чынара Б.': 'Chynara B.', 'Мээрим А.': 'Meerim A.', 'Гүлзат Н.': 'Gulzat N.',
};
const SALON: Record<Locale, string> = { ru: 'Салон «Пример»', ky: 'Салон «Мисал»', en: 'Sample Salon' };
const BRANCH: Record<Locale, string> = { ru: 'Центр', ky: 'Борбор', en: 'Centre' };
export const CUT: Record<Locale, string> = { ru: 'Стрижка', ky: 'Чач кыркуу', en: 'Haircut' };

const NOTE: Record<Locale, string> = {
    ru: 'Тёплый каштан, корни раз в месяц. Кофе без сахара.',
    ky: 'Жылуу каштан түсү, тамырын айына бир жолу. Кофени кантсыз ичет.',
    en: 'Warm chestnut, roots once a month. Coffee, no sugar.',
};

export type Service = { id: string; minutes: number; price: number; name: string };

/**
 * Salons of this script, one that was only half made too. Tables that do not go with their business (history that
 * production never deletes) come first; the owner's account stays, an account is deleted only by its own command.
 */
export async function removeSalons(admin: SupabaseClient) {
    const { data: salons } = await admin.from('businesses').select('id').like('slug', 'primer-%');
    for (const { id } of salons ?? []) {
        const left: (string | undefined)[] = [];
        for (const table of ['staff_shifts', 'bookings', 'staff_schedule_versions', 'staff_home_branch_changes', 'staff_finance_operation_logs']) {
            left.push((await admin.from(table).delete().eq('biz_id', id)).error?.message);
        }
        left.push((await admin.from('businesses').delete().eq('id', id)).error?.message);
        if (left.some(Boolean)) console.warn(`the made-up salon ${id} is still in the local stack: ${left.filter(Boolean).join('; ')}`);
    }
}

export async function createSalon(admin: SupabaseClient, locale: Locale) {
    const tag = Date.now();
    const called = (name: string) => (locale === 'en' ? LATIN[name] : name);
    const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
        const { data, error } = await admin.from(table).insert(row).select('*').single();
        if (error) throw new Error(`${table}: ${error.message}`);
        return String((data as { id?: string }).id ?? '');
    };
    const person = async (mailbox: string, name: string) => {
        const { data: account, error } = await admin.auth.admin.createUser({ email: mailbox, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, user_metadata: { full_name: name } });
        if (error || !account.user) throw new Error(`account: ${error?.message}`);
        const profile = await admin.from('profiles').upsert({ id: account.user.id, full_name: called(name), preferred_locale: locale });
        if (profile.error) throw new Error(`profile: ${profile.error.message}`);
        return account.user.id;
    };
    const email = `shots-${tag}@kezek.test`;
    const masterEmail = `shots-master-${tag}@kezek.test`;
    const owner = await person(email, 'Айжан');
    const aigulAccount = await person(masterEmail, 'Айгуль');
    const deskEmail = `shots-desk-${tag}@kezek.test`;
    const desk = await person(deskEmail, 'Нургуль О.');

    const slug = `primer-${tag}`;
    const biz = await insert('businesses', { name: SALON[locale], slug, tz: 'Asia/Bishkek', is_approved: true, owner_id: owner });
    const role = await admin.from('roles').select('id').eq('key', 'owner').single();
    if (role.error) throw new Error(`roles: ${role.error.message}`);
    await insert('user_roles', { user_id: owner, biz_id: biz, role_id: role.data.id });

    const intervals = [{ start: '09:00', end: '20:00' }];
    const branch = await insert('branches', { biz_id: biz, name: BRANCH[locale], address: 'Ош, ул. Примерная, 1', is_active: true });
    const administrator = await admin.from('branch_admins').insert({ branch_id: branch, user_id: desk });
    if (administrator.error) throw new Error(`administrator: ${administrator.error.message}`);
    for (let day = 0; day < 7; day++) await insert('branch_working_hours', { biz_id: biz, branch_id: branch, day_of_week: day, intervals, breaks: [] });
    const service = async (name_ru: string, name_ky: string, name_en: string, minutes: number, price: number): Promise<Service> => ({
        id: await insert('services', { biz_id: biz, branch_id: branch, name_ru, name_ky, name_en, duration_min: minutes, price_from: price, price_to: price, active: true }),
        minutes, price, name: { ru: name_ru, ky: name_ky, en: name_en }[locale],
    });
    const cut = await service(CUT.ru, CUT.ky, CUT.en, 30, 500);
    const colour = await service('Окрашивание', 'Чач боёо', 'Colouring', 90, 2500);
    const styling = await service('Укладка', 'Чач жасалгалоо', 'Styling', 45, 700);
    const manicure = await service('Маникюр', 'Маникюр', 'Manicure', 60, 800);
    const master = async (full_name: string, services: Service[], account: Record<string, string> = {}) => {
        const staff = await insert('staff', { biz_id: biz, branch_id: branch, full_name, is_active: true, percent_master: 60, percent_salon: 40, ...account });
        await insert('staff_branch_assignments', { biz_id: biz, staff_id: staff, branch_id: branch, valid_from: '2026-01-01' });
        for (const { id } of services) await insert('service_staff', { service_id: id, staff_id: staff, is_active: true });
        await insert('staff_schedule_versions', { ...publishedWeek({ biz_id: biz, branch_id: branch, staff_id: staff }, intervals), effective_from: businessDate(-120) });
        return staff;
    };
    const aigul = await master(called('Айгуль'), [cut, colour, styling], { user_id: aigulAccount, email: masterEmail });
    const nurai = await master(called('Нурай'), [manicure]);
    const bakyt = await master(called('Бакыт'), [cut]);

    let client = 0;
    const phones = new Map<string, string>();
    const phoneOf = (name: string) => phones.get(name) ?? phones.set(name, `+99670000${String(5000 + client++)}`).get(name)!;
    const visit = async (staff: string, what: Service, day: number, time: string, name: string, status: string) => {
        const start = new Date(`${businessDate(day)}T${time}:00+06:00`);
        const id = await insert('bookings', {
            biz_id: biz, branch_id: branch, service_id: what.id, staff_id: staff, client_name: called(name), client_phone: phoneOf(name), status, source: 'dashboard',
            start_at: start.toISOString(), end_at: new Date(start.getTime() + what.minutes * 60_000).toISOString(),
        });
        return { id, name, what, day };
    };

    // The day of the calendar is yesterday: its visits are done, missed or still to be marked.
    const day = -1;
    const first = await visit(aigul, cut, day, '09:30', 'Бегимай Т.', 'paid');
    const star = 'Жылдыз А.';
    const visits = [await visit(aigul, colour, day, '10:30', star, 'paid')];
    await visit(aigul, styling, day, '13:00', 'Алина М.', 'no_show');
    await visit(aigul, cut, day, '15:00', 'Салтанат К.', 'confirmed');
    await visit(nurai, manicure, day, '10:00', 'Нургуль О.', 'paid');
    await visit(nurai, manicure, day, '12:00', 'Диана В.', 'paid');
    await visit(nurai, manicure, day, '16:00', 'Асель Ж.', 'confirmed');
    await visit(bakyt, cut, day, '11:00', 'Азамат К.', 'paid');
    await visit(bakyt, cut, day, '14:30', 'Эмир С.', 'confirmed');
    // The past of the client whose card is shown.
    for (const [ago, what, time, status] of [
        [-29, colour, '11:00', 'paid'], [-43, cut, '12:00', 'paid'], [-58, colour, '10:30', 'paid'], [-72, styling, '17:00', 'no_show'], [-86, colour, '11:00', 'paid'],
    ] as const) {
        const made = await visit(aigul, what, ago, time, star, status);
        if (status === 'paid') visits.push(made);
    }
    // What she spent is read from the lines of the shifts, a line belongs to the shift of its day.
    for (const { id, name, what, day: date } of visits) {
        const past = await insert('staff_shifts', {
            staff_id: aigul, biz_id: biz, branch_id: branch, shift_date: businessDate(date), opened_at: `${businessDate(date)}T09:00:00+06:00`, status: 'open', percent_master: 60, percent_salon: 40,
        });
        await insert('staff_shift_items', { shift_id: past, booking_id: id, client_name: called(name), service_name: what.name, service_amount: what.price });
        const { error: closing } = await admin.from('staff_shifts').update({
            status: 'closed', closed_at: `${businessDate(date)}T20:00:00+06:00`, total_amount: what.price, master_share: what.price * 0.6, salon_share: what.price * 0.4, hours_worked: 11,
        }).eq('id', past);
        if (closing) throw new Error(`closing: ${closing.message}`);
    }
    // Tomorrow is partly taken: the client sees what is left.
    for (const [time, what] of [['09:30', cut], ['11:00', colour], ['15:00', styling], ['18:00', cut]] as const) await visit(aigul, what, 1, time, 'Бегимай Т.', 'confirmed');

    const card = await insert('business_clients', { biz_id: biz, phone_e164: phoneOf(star) });
    await insert('business_client_notes', { biz_id: biz, business_client_id: card, body: NOTE[locale], pinned: true, author_user_id: owner });
    const shift = await insert('staff_shifts', {
        staff_id: aigul, biz_id: biz, branch_id: branch, shift_date: businessDate(), opened_at: `${businessDate()}T09:00:00+06:00`, status: 'open', percent_master: 60, percent_salon: 40,
    });
    for (const [name, what] of [['Чынара Б.', colour], ['Мээрим А.', styling], ['Гүлзат Н.', cut]] as const) {
        await insert('staff_shift_items', { shift_id: shift, client_name: called(name), service_name: what.name, service_amount: what.price });
    }

    return { slug, email, masterEmail, deskEmail, owner, biz, branch, aigul, visits: [first, ...visits], called, insert, master: called('Айгуль'), star: called(star), day: businessDate(day) };
}

export async function maskPhones(page: Page) {
    await page.evaluate(() => {
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) walk.currentNode.textContent = walk.currentNode.textContent!.replace(/\+996[\d ()-]{9,}/g, '+996 ••• ••• •••');
    });
}

/** `height` of the page from `air` above the top of `place` (or from under it), as WebP at 2x. The converter is an empty page: the site's security policy does not bind it. */
export async function picture(page: Page, converter: Page, place: Locator, file: string, height: number, under = false, air = 0) {
    await maskPhones(page);
    await page.evaluate(() => document.fonts.ready);
    const box = (await place.boundingBox())!;
    const png = await page.screenshot({ clip: { x: 0, y: Math.max(0, (under ? box.y + box.height : box.y) - air), width: WIDTH, height }, animations: 'disabled' });
    const webp = await converter.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext('2d')!.drawImage(image, 0, 0);
        return canvas.toDataURL('image/webp', 0.85).split(',')[1];
    }, png.toString('base64'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(webp, 'base64'));
}

export async function phone(browser: Browser, locale: Locale, email?: string, tall = TALL) {
    // Higher than a phone: the whole picture is on the screen, and the bars at the bottom stay out of it.
    const context = await browser.newContext({ baseURL: getBaseUrl(), viewport: { width: WIDTH, height: tall }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light', reducedMotion: 'reduce' });
    if (email) await context.addCookies(await createSessionCookies(email));
    await context.addCookies([{ name: 'kezek_lang', value: locale, url: getBaseUrl() }]);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const open = async (address: string) => {
        await page.goto(address);
        await waitForHydration(page);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await page.addStyleTag({ content: 'nextjs-portal { display: none }' });
    };
    return { context, page, open };
}
