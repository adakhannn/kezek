/**
 * E2E: клиент пришёл без записи (docs/WALK_IN_QUEUE.md §17).
 * - «Принять клиента» при выключенной очереди: визит идёт сразу, мастер на экране видит QR;
 * - клиент без входа сначала входит, вошедший сохраняет визит себе, второму он уже не достанется;
 * - следующий клиент: мастер сначала читает, что прежний визит завершится и что скоро запись;
 * - «Готово»: услуга с ценой сама в открытой смене, один раз;
 * - QR зала: при выключенной очереди — «подойдите к мастеру», с включённой — место в очереди к свободному мастеру.
 *
 * Визитам нужно два часа до полуночи по Бишкеку, позже спека пропускается.
 * E2E_SHOTS_DIR=<dir>: экраны 1280 и 375 px.
 */
import { expect, test, type Page } from './fixtures';
import { ensureShiftOpen } from './flows';
import { createOwnSalon, OWN_SALON_ENV, openPage as open, pageOf } from './ownSalon';
import { getBaseUrl, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('take-client.spec.ts', OWN_SALON_ENV);

const minutesLeft = 1440 - Math.floor(((Date.now() + 6 * 3_600_000) % 86_400_000) / 60_000);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(minutesLeft < 120, 'take-client.spec.ts: the visits would not end before midnight in Bishkek');

const SIZES = [['laptop', 1280, 900], ['phone', 375, 812]] as const;
/** The master's board reads itself again every 15 s. */
const POLL = { timeout: 40_000 };

async function shots(page: Page, name: string) {
    const dir = process.env.E2E_SHOTS_DIR;
    const before = page.viewportSize();
    for (const [size, width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        if (dir) await page.screenshot({ path: `${dir}/${name}-${size}.png`, fullPage: !name.endsWith('qr') });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(wide, `${name} ${size}: шире экрана`).toBeLessThanOrEqual(0);
    }
    if (before) await page.setViewportSize(before);
}

test('клиент без записи: мастер принимает, клиент сохраняет визит, услуга в смене', async ({ browser }) => {
    test.setTimeout(480_000);
    const salon = await createOwnSalon({
        tag: 'take', name: 'E2E Салон без записи', master: 'E2E Мастер зала', visitor: 'E2E По записи', client: 'E2E Из зала', startedMinAgo: 90,
    });
    const { data: visit, error: visitError } = await salon.admin.from('bookings').select('branch_id, service_id').eq('id', salon.visitId).single();
    if (visitError) throw new Error(visitError.message);
    const master = await pageOf(browser, salon.master);
    const client = await pageOf(browser, salon.client);
    const stranger = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();
    const form = master.getByTestId('take-client-form');
    const lines = async () => {
        const { data, error } = await salon.admin.from('staff_shift_items').select('service_name, service_amount, shift:staff_shifts!inner(biz_id)').eq('shift.biz_id', salon.bizId);
        if (error) throw new Error(`E2E staff_shift_items: ${error.message}`);
        return data.map(({ service_name, service_amount }) => ({ service_name, service_amount: Number(service_amount) }));
    };
    const cut = { service_name: 'Стрижка', service_amount: 500 };
    let visitPath = '';

    await test.step('мастер открывает смену и начинает визит без имени и телефона', async () => {
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await open(master, '/staff');
        await master.getByTestId('take-client-open').click();
        await shots(master, '1-form');
        // The only service is chosen already; the key of the visit is in the answer behind the QR.
        const [link] = await Promise.all([master.waitForResponse(/\/visit-link$/), master.getByTestId('take-client-submit').click()]);
        await expect(master.getByText('Клиент наводит камеру и входит через Google или Telegram.')).toBeVisible();
        await master.waitForLoadState('networkidle');
        visitPath = new URL(((await link.json()) as { data: { url: string } }).data.url).pathname;
        await shots(master, '2-qr');
        await master.keyboard.press('Escape');
        await expect(master.getByText('После «Готово» услуга сама попадёт в смену.')).toBeVisible();
        // The newest QR is the one that works.
        const [again] = await Promise.all([master.waitForResponse(/\/visit-link$/), master.getByTestId('visit-qr-button').click()]);
        visitPath = new URL(((await again.json()) as { data: { url: string } }).data.url).pathname;
    });

    await test.step('визит сохраняет один человек', async () => {
        await open(stranger, visitPath);
        await expect(stranger.getByTestId('visit-sign-in')).toHaveAttribute('href', `/auth/sign-in?redirect=${encodeURIComponent(visitPath)}`);
        await open(client, visitPath);
        await shots(client, '3-save');
        await client.getByTestId('visit-save').click();
        await expect(client.getByText('Визит сохранён')).toBeVisible();
        await open(stranger, visitPath);
        await expect(stranger.getByText('Этот визит уже сохранён')).toBeVisible();
        await expect(master.getByTestId('visit-qr-kept')).toContainText('E2E Из зала', POLL);
        await master.keyboard.press('Escape');
    });

    await test.step('следующий клиент: сначала вопрос, потом прежний визит закончен и стоит в смене', async () => {
        // The first visit holds its half an hour: the booking comes after it, and the next visit, longer now, runs into it.
        await salon.admin.from('services').update({ duration_min: 45 }).eq('id', visit.service_id);
        const soon = new Date(Date.now() + 32 * 60_000);
        const { error } = await salon.admin.from('bookings').insert({
            biz_id: salon.bizId, branch_id: visit.branch_id, service_id: visit.service_id, staff_id: salon.staffId, client_name: 'E2E Скоро', client_phone: '+996700000302',
            status: 'confirmed', source: 'dashboard', start_at: soon.toISOString(), end_at: new Date(soon.getTime() + 30 * 60_000).toISOString(),
        });
        if (error) throw new Error(error.message);
        await master.getByTestId('take-client-open').click();
        await form.getByLabel('Имя').fill('E2E Второй');
        await master.getByTestId('take-client-submit').click();
        const asks = master.getByTestId('take-client-asks');
        await expect(asks).toContainText('Сейчас у вас E2E Из зала: этот визит завершится.');
        await expect(asks).toContainText('запись: E2E Скоро. Этот визит займёт 45 мин.');
        expect(await lines()).toEqual([]);
        await shots(master, '4-asks');
        await master.getByTestId('take-client-anyway').click();
        await expect(master.getByText('Клиент наводит камеру и входит через Google или Telegram.')).toBeVisible();
        await master.keyboard.press('Escape');
        expect(await lines()).toEqual([cut]);
        // By the links of the cabinet, as a person goes: the shift page remembers what it showed.
        const go = (path: string) => master.locator(`a[href="${path}"]`).locator('visible=true').first().click();
        await go('/staff/finance');
        await expect(master.getByRole('button', { name: 'Клиенты (1)' })).toBeVisible({ timeout: 30_000 });
        await master.getByRole('button', { name: 'Закрыть смену' }).click();
        await expect(master.getByRole('dialog')).toContainText('Визит ещё идёт. Сначала нажмите «Готово»');
        await shots(master, '5-close');
        await master.getByRole('button', { name: 'Не закрывать' }).click();
        await go('/staff');
        await master.getByRole('button', { name: /^Готово/ }).click();
        await expect.poll(lines).toEqual([cut, cut]);
        await go('/staff/finance');
        await master.getByRole('button', { name: 'Клиенты (2)' }).click({ timeout: 30_000 });
        await expect(master.getByText('E2E Второй').first()).toBeVisible();
        await shots(master, '5-shift');
    });

    await test.step('QR зала', async () => {
        const hall = `/h/${visit.branch_id}`;
        await open(stranger, hall);
        await expect(stranger.getByText('Подойдите к мастеру: если он свободен, примет вас сразу.')).toBeVisible();
        await expect(stranger.getByTestId('hall-sign-in')).toHaveCount(0);
        // Nobody is booked any more: the master sits idle.
        await salon.admin.from('bookings').update({ status: 'cancelled' }).eq('biz_id', salon.bizId).eq('client_name', 'E2E Скоро');
        const { error } = await salon.admin.from('businesses').update({ walk_in_queue_mode: 'clients', walk_in_join_radius_m: null }).eq('id', salon.bizId);
        if (error) throw new Error(error.message);
        await open(stranger, hall);
        await expect(stranger.getByTestId('hall-sign-in')).toHaveAttribute('href', `/auth/sign-in?redirect=${encodeURIComponent(`${hall}?queue=1`)}`);
        await expect(stranger.getByTestId('hall-time-open')).toHaveAttribute('href', /^\/b\//);
        await shots(stranger, '6-hall');
        await open(client, `${hall}?queue=1`);
        const join = client.getByTestId('walk-in-queue-form');
        await join.getByLabel(/^Стрижка/).check();
        await join.getByTestId('walk-in-queue-join').click();
        await join.getByTestId('walk-in-queue-phone').fill('700000612');
        await shots(client, '7-now');
        await join.getByTestId('walk-in-queue-join').click();
        await expect(client.getByTestId('my-queue-headline')).toHaveText('Мастер свободен, проходите');
        await shots(client, '8-go');
    });
});
