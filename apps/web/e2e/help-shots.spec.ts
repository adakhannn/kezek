/**
 * The pictures of the guides (/help, docs/HELP.md): phone screens of a made-up salon with the number of the step on the
 * button that step names, written to public/help/<language>/<role>-<topic>.webp. Not a check: it runs only when asked,
 * after one of these screens or a guide has changed. The local site needs SUPPLIES_ENABLED=true.
 *   HELP_SHOTS=all node node_modules/@playwright/test/cli.js test e2e/help-shots.spec.ts --workers=1
 *   HELP_SHOTS=owner-link,owner-services HELP_SHOTS_LOCALES=ru … — only these
 */
import path from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';

import { HELP_LABELS, type HelpLabel } from '../../../packages/shared-client/src/help';
import { en } from '../src/app/_components/i18n/dictionaries/en';
import { ky } from '../src/app/_components/i18n/dictionaries/ky';
import { ru } from '../src/app/_components/i18n/dictionaries/ru';

import { expect, test, type Locator, type Page } from './fixtures';
import { businessDate } from './flows';
import { connect, createSalon, CUT, LOCALES, maskPhones, phone, picture, removeSalons, type Locale } from './sampleSalon';
import { skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('help-shots.spec.ts', ['HELP_SHOTS', 'E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

test.describe.configure({ mode: 'serial', timeout: 1_800_000 });

/** The height of a picture in CSS pixels: HELP_SHOT in app/help/shots.ts. */
const HEIGHT = 560;
const OUT = path.join(__dirname, '..', 'public', 'help');
const DICTIONARIES: Record<Locale, Record<string, string>> = { ru, ky, en };

const only = (process.env.HELP_SHOTS ?? '').split(',').filter((name) => name && name !== 'all');
const locales = LOCALES.filter((locale) => !process.env.HELP_SHOTS_LOCALES || process.env.HELP_SHOTS_LOCALES.split(',').includes(locale));

type Salon = Awaited<ReturnType<typeof createSalon>>;
type View = { page: Page; open: (address: string) => Promise<void> };
type Scene = { salon: Salon; locale: Locale; code: string; owner: View; master: View; desk: View; guest: View; word: (name: HelpLabel) => string; text: (key: string) => string };
/** Where the picture begins and which steps are marked on it. */
type Shot = { from: Locator; under?: boolean; air?: number; marks: [step: number, target: Locator][] };

const WORDS: Record<Locale, { prepaid: string; card: string; seventh: string; first: string; gloves: string; dye: string; foil: string; gifts: [string, string]; reviews: [string, string, string] }> = {
    ru: { prepaid: '5 стрижек', card: 'Клубная карта', seventh: 'Каждый 7-й визит бесплатно', first: 'Скидка на первый визит', gloves: 'Перчатки', dye: 'Краска, тёплый каштан', foil: 'Фольга', gifts: ['Гульнара', 'Мээрим, с днём рождения!'],
        reviews: ['Всё быстро и аккуратно.', 'Спасибо, цвет получился именно такой.', 'Приду ещё.'] },
    ky: { prepaid: '5 чач кыркуу', card: 'Клубдук карта', seventh: 'Ар бир 7-визит акысыз', first: 'Биринчи визитке арзандатуу', gloves: 'Кол каптар', dye: 'Боёк, жылуу каштан', foil: 'Фольга', gifts: ['Гульнара', 'Мээрим, туулган күнүң менен!'],
        reviews: ['Баары тез жана тыкан.', 'Рахмат, түсү так ошондой чыкты.', 'Дагы келем.'] },
    en: { prepaid: '5 haircuts', card: 'Club card', seventh: 'Every 7th visit free', first: 'First visit discount', gloves: 'Gloves', dye: 'Dye, warm chestnut', foil: 'Foil', gifts: ['Gulnara', 'Meerim, happy birthday!'],
        reviews: ['Quick and neat.', 'Thank you, exactly the colour I wanted.', 'I will come again.'] },
};

/** What the guides speak about and the business page does not show: packages, promotions, supplies, reviews. */
async function furnish(admin: SupabaseClient, salon: Salon, locale: Locale) {
    const { insert, biz, branch, owner } = salon;
    const words = WORDS[locale];
    // A place with one branch and a limit of one is not offered another.
    const { error } = await admin.from('businesses').update({ branch_limit: 2, walk_in_queue_mode: 'staff' }).eq('id', biz);
    if (error) throw error;
    await insert('visit_package_plans', { biz_id: biz, name_ru: words.prepaid, visit_count: 5, validity_days: 90, discount_type: 'percent', discount_value: 0, price: 2000 });
    await insert('visit_package_plans', { biz_id: biz, name_ru: words.card, visit_count: 10, validity_days: 365, discount_type: 'percent', discount_value: 10 });
    await insert('branch_promotions', { biz_id: biz, branch_id: branch, promotion_type: 'free_after_n_visits', params: { visit_count: 7 }, title_ru: words.seventh, is_active: true });
    await insert('branch_promotions', { biz_id: biz, branch_id: branch, promotion_type: 'first_visit_discount', params: { discount_percent: 10 }, title_ru: words.first, is_active: true });
    let code = '';
    for (const [amount, recipient] of [[3000, words.gifts[0]], [1000, words.gifts[1]]] as const) {
        const sale = await admin.rpc('sell_gift_certificate', { p_biz_id: biz, p_actor_id: owner, p_amount: amount, p_payment_method: 'cash', p_branch_id: branch, p_recipient_name: recipient, p_giver_name: null, p_request_id: crypto.randomUUID() });
        if (sale.error) throw sale.error;
        code ||= (sale.data as { certificate: { code: string } }).certificate.code;
    }
    const round = await insert('supply_rounds', { biz_id: biz, branch_id: branch, status: 'open', planned_date: businessDate(2) });
    for (const [name, urgency, qty] of [[words.gloves, 'out', '2'], [words.dye, 'low', '4'], [words.foil, 'none', null]] as const) {
        await insert('supply_items', { round_id: round, biz_id: biz, branch_id: branch, name, name_key: name.toLowerCase(), urgency, qty, created_by: owner, created_by_kind: 'manager' });
    }
    for (const [index, { id }] of salon.visits.slice(0, 3).entries()) {
        await insert('reviews', { booking_id: id, rating: index === 0 ? 4 : 5, comment: words.reviews[index], guest_phone: `+99670000${String(5000 + index)}` });
    }
    return { code };
}

/** The number of the step stands on what the step names: the reader sees at once where to press. */
async function mark(step: number, target: Locator) {
    await target.evaluate((element, number) => {
        // A heading is as wide as the page and stands close to its text: the ring goes around its words.
        const words = /^H[1-6]$/.test(element.tagName);
        const range = document.createRange();
        range.selectNodeContents(element);
        const { left, top, right, width, height } = (words ? range : element).getBoundingClientRect();
        const gap = words ? 3 : 5;
        const round = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 6;
        const place = (style: string, words = '') => {
            const piece = document.createElement('div');
            piece.dataset.helpMark = String(number);
            piece.textContent = words;
            piece.style.cssText = `position:fixed;pointer-events:none;box-sizing:border-box;${style}`;
            document.body.append(piece);
        };
        place(`left:${left - gap - (words ? 4 : 0)}px;top:${top - gap}px;width:${width + gap * 2 + (words ? 8 : 0)}px;height:${height + gap * 2}px;border:3px solid #6d35d0;border-radius:${Math.min(round + 5, height / 2 + 5)}px;z-index:2147483646`);
        place(`left:${Math.min(right - 12, document.documentElement.clientWidth - 30)}px;top:${top - 18}px;width:28px;height:28px;border-radius:50%;background:#6d35d0;color:#fff;font-size:16px;line-height:28px;font-weight:700;text-align:center;z-index:2147483647`, String(number));
    }, step);
}

/** What a step tells to press: a button, a link or a tab. */
const press = (page: Page, name: string) => page.getByRole('button', { name }).or(page.getByRole('link', { name })).or(page.getByRole('tab', { name })).first();
const title = (page: Page) => page.getByRole('heading', { level: 1 }).first();
/** The administrator's day with bookings on it: today of the made-up salon is empty. */
async function deskDay(page: Page, day: string) {
    await page.locator('input[type="date"]').fill(day);
    await expect(page.getByTestId('desk-booking').first()).toBeVisible();
}

/** A name is `<role>-<topic>`, as in app/help/shots.ts. */
/** Puts the words of the example in place of the test ones, once the page has finished drawing itself: a later drawing would bring them back. */
async function reword(target: Locator, was: string, now: string): Promise<void> {
    await expect(target).toBeVisible();
    await target.page().waitForLoadState('networkidle');
    const element = await target.elementHandle();
    await element!.evaluate((node, [from, to]) => { node.textContent = node.textContent!.replace(from, to); }, [was, now]);
    await target.page().waitForTimeout(1_500);
    expect(await element!.textContent()).toContain(now);
}

const SCENES: Record<string, (scene: Scene) => Promise<Shot>> = {
    'owner-link': async ({ owner: { page, open }, salon, word }) => {
        await open('/dashboard');
        const block = page.getByTestId('booking-link-card');
        await reword(block.getByText(salon.slug), salon.slug, 'primer');
        return { from: block, marks: [[2, block.getByRole('button', { name: word('copyLink') })], [3, block.getByRole('link', { name: word('shareOpen') })]] };
    },
    'owner-page': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/settings');
        const heading = page.getByRole('heading', { name: word('aboutBusiness') });
        return { from: heading, marks: [[1, heading]] };
    },
    'owner-days-off': async ({ owner: { page, open } }) => {
        await open('/dashboard/staff/days-off');
        return { from: page.getByTestId('days-off-settings'), marks: [[2, page.getByTestId('days-off-enabled')]] };
    },
    'owner-requests': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/settings');
        const block = page.getByTestId('booking-cancel-setting');
        return { from: block, marks: [[3, block.getByText(word('whoCancels')).first()]] };
    },
    'owner-digest': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/settings');
        // The settings are longer than the screen of the other pictures.
        await page.setViewportSize({ width: 390, height: 9000 });
        const block = page.getByTestId('weekly-digest-settings');
        return { from: block, marks: [[2, block.getByRole('heading', { name: word('digest') }).or(block.getByText(word('digest'), { exact: true })).first()]] };
    },
    'owner-notes': async ({ owner: { page, open }, salon, word }) => {
        await open('/dashboard/clients');
        await page.getByTestId('client-row').filter({ hasText: salon.star }).first().click();
        const add = press(page, word('addNote'));
        await expect(add).toBeVisible();
        return { from: add, air: 260, marks: [[2, add]] };
    },
    'owner-shift-fix': async ({ owner: { page, open }, salon, word, text }) => {
        await open(`/dashboard/staff/${salon.aigul}/finance`);
        await press(page, text('staff.finance.tabs.shift')).click();
        await page.getByTestId('date-picker').click();
        // Yesterday may be a day of the month before.
        const calendar = page.getByRole('dialog');
        if (salon.day.slice(0, 7) !== businessDate().slice(0, 7)) await calendar.getByRole('button', { name: text('datePicker.prevMonth') }).click();
        await calendar.locator(`[data-day="${salon.day}"] button`).click();
        const reopen = press(page, word('reopenShift'));
        await expect(reopen).toBeVisible();
        return { from: reopen, air: 290, marks: [[2, reopen]] };
    },
    'client-book': async ({ guest: { page, open }, salon, locale, word }) => {
        await open(`/b/${salon.slug}`);
        // The bar with the button stands at the bottom of the screen, so the screen is as high as the picture.
        await page.setViewportSize({ width: 390, height: HEIGHT });
        const services = page.getByTestId('services-section');
        await services.getByRole('checkbox', { name: CUT[locale] }).click();
        const next = page.getByTestId('choose-time');
        await expect(next).toContainText(word('chooseTime'));
        await services.evaluate((element) => window.scrollTo({ top: element.getBoundingClientRect().top + window.scrollY - 120, behavior: 'instant' }));
        return { from: next, air: HEIGHT, marks: [[2, next]] };
    },
    'client-certificate': async ({ guest: { page, open }, code, text }) => {
        await page.setViewportSize({ width: 390, height: 5000 });
        await open(`/g/${code}`);
        return { from: page.getByTestId('certificate-page'), air: 0, marks: [[2, press(page, text('certificates.page.book'))]] };
    },
    'owner-services': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/services');
        return { from: page.getByRole('heading', { level: 1 }), marks: [[1, page.getByRole('link', { name: word('addService') }).first()]] };
    },
    'owner-branches': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/branches');
        return { from: page.getByRole('heading', { level: 1 }), marks: [[1, page.getByRole('link', { name: word('addBranch') }).first()], [3, page.getByRole('link', { name: word('editBranch'), exact: true }).first()]] };
    },
    'owner-team': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/staff');
        return { from: page.getByRole('heading', { level: 1 }), marks: [[1, page.getByRole('link', { name: word('addMaster') }).first()]] };
    },
    'owner-schedule': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/schedule');
        const day = page.getByTestId(`team-cell-${businessDate(1)}`).first();
        return { from: page.getByTestId('team-week-range'), marks: [[2, day], [3, page.getByRole('heading', { name: word('closeBranch') })]] };
    },
    'owner-administrator': async ({ owner: { page, open }, salon, word }) => {
        await open('/dashboard/staff');
        const block = page.getByTestId('administrators');
        await reword(block.getByText(salon.deskEmail), salon.deskEmail, 'nurgul@example.com');
        return { from: block, marks: [[1, block.getByRole('button', { name: word('inviteAdministrator') })]] };
    },
    'owner-bookings': async ({ owner: { page, open }, salon, word }) => {
        await open('/dashboard/bookings');
        await page.locator('input[type="date"]').fill(salon.day);
        await expect(page.getByTestId('calendar-booking').first()).toBeVisible();
        return { from: page.getByRole('heading', { level: 1 }), marks: [[2, page.getByRole('button', { name: word('newBooking') }).first()]] };
    },
    'owner-clients': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/clients');
        await expect(page.getByTestId('client-row').first()).toBeVisible();
        return { from: page.getByRole('heading', { level: 1 }), marks: [[2, page.getByRole('button', { name: word('importClients') }).first()]] };
    },
    'owner-packages': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/visit-packages');
        return { from: page.getByRole('main'), air: 0, marks: [[2, page.getByRole('link', { name: word('createPackage') }).first()]] };
    },
    'owner-certificates': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/gift-certificates');
        await expect(page.getByTestId('certificate-row').first()).toBeVisible();
        return { from: page.getByRole('heading', { level: 1 }), marks: [[2, page.getByRole('button', { name: word('sellCertificate') }).first()]] };
    },
    'owner-promotions': async ({ owner: { page, open }, salon, word }) => {
        await open(`/dashboard/branches/${salon.branch}`);
        const heading = page.getByRole('heading', { name: word('branchPromotions') });
        return { from: heading, marks: [[1, page.getByRole('button', { name: word('addPromotion') })], [4, page.getByRole('button', { name: word('stopPromotion') }).first()]] };
    },
    'owner-money': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/finance');
        const cash = page.getByRole('heading', { name: word('cash') }).first();
        return { from: cash, marks: [[2, cash]] };
    },
    'owner-reports': async ({ owner: { page, open }, text }) => {
        await open('/dashboard/analytics');
        const period = page.getByRole('region', { name: text('reports.period') });
        await expect(page.getByTestId('reports-as-of')).toBeVisible();
        return { from: period, marks: [[1, period.getByRole('radiogroup').or(period.getByRole('group')).first()]] };
    },
    'owner-reviews': async ({ owner: { page, open }, salon, word }) => {
        await open(`/dashboard/staff/${salon.aigul}`);
        const heading = page.getByRole('heading', { name: word('masterReviews'), exact: true });
        return { from: heading, marks: [[3, heading]] };
    },
    'owner-supplies': async ({ owner: { page, open }, word }) => {
        await open('/dashboard/supplies');
        return { from: page.getByRole('heading', { level: 1 }), marks: [[3, page.getByRole('button', { name: word('startShopping') })]] };
    },
    'owner-sections': async ({ owner: { page, open } }) => {
        await open('/dashboard/settings/sections');
        return { from: page.getByTestId('sections-settings'), marks: [[2, page.getByTestId('sections-settings').getByRole('switch').first()]] };
    },
    'master-bookings': async ({ master: { page, open }, word }) => {
        await open('/staff/bookings');
        return { from: title(page), marks: [[3, press(page, word('createBooking'))]] };
    },
    'master-notes': async ({ master: { page, open }, salon, word }) => {
        await open('/staff/bookings');
        await press(page, word('pastBookings')).click();
        await page.getByRole('button', { name: salon.star }).first().click();
        const add = press(page, word('addNote'));
        await expect(add).toBeVisible();
        return { from: add, air: 260, marks: [[2, add]] };
    },
    'master-link': async ({ master: { page, open }, salon, text }) => {
        await open('/staff/share');
        const address = page.getByTestId('share-url');
        await reword(address, salon.slug, 'primer');
        return { from: page.getByRole('heading', { name: text('share.link'), exact: true }), marks: [[2, press(page, text('dashboard.bookingLink.copy'))]] };
    },
    'master-take': async ({ master: { page, open } }) => {
        await open('/staff');
        const take = page.getByTestId('take-client-open');
        return { from: take, air: 160, marks: [[1, take]] };
    },
    'master-queue': async ({ master: { page, open }, word }) => {
        await open('/staff');
        const add = press(page, word('addToQueue'));
        return { from: add, air: 220, marks: [[5, add]] };
    },
    'master-cannot': async ({ master: { page, open }, word, text }) => {
        await open('/staff/bookings');
        await press(page, text('staff.cabinet.bookings.card.details')).click();
        const ask = press(page, word('cannotTake'));
        await expect(ask).toBeVisible();
        return { from: ask, air: 380, marks: [[1, ask]] };
    },
    'master-shift': async ({ master: { page, open }, word }) => {
        await open('/staff/finance');
        await press(page, word('shiftClients')).click();
        return { from: title(page), marks: [[2, press(page, word('addShiftClient'))]] };
    },
    'master-schedule': async ({ master: { page, open }, word }) => {
        await open('/staff/schedule');
        return { from: title(page), marks: [[2, press(page, word('askDayOff'))]] };
    },
    'master-review': async ({ master: { page, open }, word }) => {
        await open('/staff/bookings');
        await press(page, word('pastBookings')).click();
        const qr = page.getByTestId('review-qr-button').first();
        return { from: qr.locator('xpath=ancestor::div[contains(@class, "border")][1]'), marks: [[1, qr]] };
    },
    'master-supplies': async ({ master: { page, open }, word }) => {
        await open('/staff/supplies');
        return { from: title(page), marks: [[1, press(page, word('addSupply'))]] };
    },
    'administrator-day': async ({ desk: { page, open }, salon, word }) => {
        await open('/administrator');
        await deskDay(page, salon.day);
        return { from: press(page, word('tabDay')), marks: [[1, press(page, word('tabDay'))]] };
    },
    'administrator-new': async ({ desk: { page, open }, word }) => {
        await open('/administrator/new');
        return { from: press(page, word('tabNew')), marks: [[1, press(page, word('tabNew'))]] };
    },
    'administrator-clients': async ({ desk: { page, open }, salon }) => {
        await open('/administrator');
        await deskDay(page, salon.day);
        return { from: page.getByTestId('desk-client-add'), marks: [[1, page.getByTestId('desk-client-add')]] };
    },
    'administrator-link': async ({ desk: { page, open }, word }) => {
        await open('/administrator');
        const [share, qr] = [press(page, word('sharePage')), press(page, word('masterQr'))];
        // In Kyrgyz the tabs take two rows, and the two buttons no longer fit into one picture.
        const apart = (await share.boundingBox())!.y - (await qr.boundingBox())!.y;
        return apart < 480 ? { from: qr, marks: [[1, share], [4, qr]] } : { from: share, air: 480, marks: [[1, share]] };
    },
    'administrator-queue': async ({ desk: { page, open }, word }) => {
        await open('/administrator/queue');
        return { from: press(page, word('tabQueue')), marks: [[1, press(page, word('tabQueue'))], [2, press(page, word('addToQueue'))]] };
    },
    'administrator-phone': async ({ desk: { page, open }, word }) => {
        await open('/administrator');
        await deskDay(page, businessDate(1));
        await page.getByTestId('desk-booking').first().click();
        return { from: page.getByTestId('desk-booking-card'), marks: [[1, press(page, word('showPhone'))]] };
    },
    'administrator-change': async ({ desk: { page, open }, word }) => {
        await open('/administrator');
        await deskDay(page, businessDate(1));
        await page.getByTestId('desk-booking').first().click();
        return { from: press(page, word('moveBooking')), air: 330, marks: [[1, press(page, word('moveBooking'))], [2, press(page, word('cancelBooking'))]] };
    },
};

test('снимки для инструкций', async ({ browser }) => {
    const admin = connect();
    const blank = await browser.newContext();
    const converter = await blank.newPage();
    const failed: string[] = [];
    try {
        await removeSalons(admin);
        for (const locale of locales) {
            const salon = await createSalon(admin, locale);
            const { code } = await furnish(admin, salon, locale);
            const text = (key: string) => DICTIONARIES[locale][key] ?? key;
            const word = (name: HelpLabel) => text((HELP_LABELS[name] as { site?: string }).site ?? '');
            const owner = await phone(browser, locale, salon.email, 5000);
            const master = await phone(browser, locale, salon.masterEmail, 5000);
            const desk = await phone(browser, locale, salon.deskEmail, 5000);
            const guest = await phone(browser, locale, undefined, 5000);
            // A place that is missing is named at once, not after a minute.
            for (const { page } of [owner, master, desk, guest]) {
                page.setDefaultTimeout(15_000);
                page.setDefaultNavigationTimeout(90_000);
            }
            for (const [name, scene] of Object.entries(SCENES)) {
                if (only.length && !only.includes(name)) continue;
                try {
                    const { from, under, air = 26, marks } = await scene({ salon, locale, code, owner, master, desk, guest, word, text });
                    const page = from.page();
                    await expect(from).toBeVisible();
                    await maskPhones(page);
                    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
                    for (const [step, target] of marks) await mark(step, target);
                    const places = () => Promise.all([from, ...marks.map(([, target]) => target)].map((target) => target.evaluate((element) => Math.round(element.getBoundingClientRect().top + window.scrollY))));
                    const marked = await places();
                    await picture(page, converter, from, path.join(OUT, locale, `${name}.webp`), HEIGHT, under, air);
                    // A page that drew itself anew after the marks leaves them beside the buttons.
                    expect(await places()).toEqual(marked);
                } catch (error) {
                    for (const [who, { page }] of Object.entries({ owner, master, desk, client: guest })) {
                        if (process.env.HELP_SHOTS_DEBUG && name.startsWith(who === 'desk' ? 'administrator' : who)) await page.screenshot({ path: path.join(process.env.HELP_SHOTS_DEBUG, `${name}.png`), clip: { x: 0, y: 0, width: 390, height: 2400 } });
                    }
                    failed.push(`${locale} ${name}: ${String(error).split('\n')[0].slice(0, 200)}`);
                }
            }
            await owner.context.close();
            await master.context.close();
            await desk.context.close();
            await guest.context.close();
        }
    } finally {
        await blank.close();
        await removeSalons(admin);
    }
    expect(failed).toEqual([]);
});
