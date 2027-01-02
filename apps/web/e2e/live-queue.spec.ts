/**
 * E2E: живая очередь и запись на время в одном расписании (docs/WALK_IN_QUEUE.md).
 * - владелец включает очередь; пока смена закрыта, на странице салона её нет, с открытой сменой она появляется;
 * - клиент видит, что его примут после визита по записи, и встаёт, только оставив номер; место показано один раз, в «Моя очередь»;
 * - без приложения и Telegram сообщение не дойдёт: клиенту это сказано заранее, стойке — когда она позвала;
 * - записанный клиент не пришёл: ожидающий получает его время, и мастер зовёт раньше;
 * - «Готово, следующий» одним нажатием, «Не подошёл» и «Вернуть в очередь»;
 * - закрывая смену, мастер видит, кто ещё впереди: места в очереди закрываются вместе с ней, записи на время остаются;
 * - смена закрыта: на сегодня клиент уже не запишется, на завтра — пожалуйста.
 *
 * Визитам нужно полтора часа до полуночи по Бишкеку, позже спека пропускается.
 * E2E_SHOTS_DIR=<dir>: экраны 1280 и 375 px.
 */
import { expect, test, type Page } from './fixtures';
import { businessDate, confirmShiftClose, ensureShiftOpen, expectBookingStep } from './flows';
import { createOwnSalon, OWN_SALON_ENV, openPage as open, pageOf } from './ownSalon';
import { skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('live-queue.spec.ts', OWN_SALON_ENV);

const minutesLeft = 1440 - Math.floor(((Date.now() + 6 * 3_600_000) % 86_400_000) / 60_000);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(minutesLeft < 90, 'live-queue.spec.ts: the visits would not end before midnight in Bishkek');

const SIZES = [['laptop', 1280, 800], ['phone', 375, 812]] as const;
/** «Моя очередь» and the board read themselves again every 15 s. */
const POLL = { timeout: 40_000 };

async function shots(page: Page, name: string) {
    const dir = process.env.E2E_SHOTS_DIR;
    const before = page.viewportSize();
    for (const [size, width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        if (dir) await page.screenshot({ path: `${dir}/${name}-${size}.png`, fullPage: true });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(wide, `${name} ${size}: шире экрана`).toBeLessThanOrEqual(0);
    }
    if (before) await page.setViewportSize(before);
}

test('живая очередь: клиент, стойка и мастер рядом с записью на время', async ({ browser }) => {
    test.setTimeout(480_000);
    const salon = await createOwnSalon({
        tag: 'queue', name: 'E2E Салон с очередью', master: 'E2E Мастер очереди', visitor: 'E2E По записи', client: 'E2E Без записи', startedMinAgo: 5,
    });
    const owner = await pageOf(browser, salon.owner);
    const master = await pageOf(browser, salon.master);
    const client = await pageOf(browser, salon.client);
    const headline = client.getByTestId('my-queue-headline');
    const expected = client.getByText(/^Ожидаемое время — \d\d:\d\d$/);
    const board = owner.getByTestId('walk-in-staff');
    /** The number of a client who joined is in the visit: the ticket knows them by the account. */
    const tickets = async () => {
        const { data, error } = await salon.admin.from('walk_in_queue_entries').select('status, close_reason, visit:bookings(client_phone)').eq('biz_id', salon.bizId).order('joined_at');
        if (error) throw new Error(`E2E walk_in_queue_entries: ${error.message}`);
        return data;
    };
    /** The days the client may choose on «Время»; their counts are cached for 30 s. */
    const expectDay = async (day: string, open_: boolean) => {
        await expect(async () => {
            await open(client, `/b/${salon.slug}`);
            await client.getByRole('checkbox', { name: /^Стрижка/ }).click();
            await client.getByTestId('choose-time-desktop').click();
            await expectBookingStep(client, 'Время');
            await expect(client.getByTestId('day-strip').locator(`button[data-day="${day}"]`)).toBeEnabled({ enabled: open_, timeout: 15_000 });
        }).toPass({ timeout: 90_000 });
    };
    const salonPage = async () => {
        const availability = client.waitForResponse((response) => response.url().includes('/api/queue/availability'));
        await open(client, `/b/${salon.slug}`);
        await availability;
    };

    await test.step('владелец включает очередь', async () => {
        await open(owner, '/dashboard/settings');
        const settings = owner.getByTestId('walk-in-queue-settings');
        await settings.getByText('Как очередь работает вместе с записью').click();
        await expect(settings.getByText('Записанного клиента она не двигает.')).toBeVisible();
        await settings.getByTestId('walk-in-mode').selectOption('clients');
        await settings.getByLabel('Не проверять, где клиент').check();
        await settings.getByTestId('walk-in-settings-save').click();
        await expect(settings.getByText('Сохранено')).toBeVisible();
        await shots(owner, '1-settings');
    });

    await test.step('пока смена закрыта, клиенту очередь не предлагают', async () => {
        await salonPage();
        await expect(client.getByTestId('walk-in-queue-block')).toHaveCount(0);
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
    });

    await test.step('клиент видит визит по записи перед собой и оставляет номер', async () => {
        await salonPage();
        await client.getByTestId('walk-in-queue-open').click();
        const form = client.getByTestId('walk-in-queue-form');
        await form.getByLabel(/^Стрижка/).check();
        await expect(form.getByText(/^Примерно в \d\d:\d\d$/).first()).toBeVisible();
        await form.getByTestId('walk-in-queue-join').click();
        await expect(client).toHaveURL(new RegExp(`/b/${salon.slug}`));
        await form.getByTestId('walk-in-queue-phone').fill('700000611');
        await shots(client, '2-join');
        await form.getByTestId('walk-in-queue-join').click();
        await expect(headline).toHaveText('Вы следующий');
        expect(await tickets()).toEqual([{ status: 'waiting', close_reason: null, visit: { client_phone: '+996700000611' } }]);
        await expect(client.getByText(/^Написать вам мы не можем\. Держите эту страницу открытой/)).toBeVisible();
        await expect(client.getByTestId('my-queue-connect-telegram')).toHaveAttribute('href', '/cabinet/profile#telegram-connection');
        await shots(client, '3-my-queue');
    });

    await test.step('место в очереди не выглядит второй записью', async () => {
        await open(client, '/cabinet/bookings');
        await expect(client.getByTestId('active-queue-card')).toContainText('Вы следующий');
        await expect(client.getByTestId('cabinet-booking-row')).toHaveCount(0);
        await shots(client, '4-my-bookings');
        await open(client, '/cabinet/queue');
    });

    await test.step('записанный клиент не пришёл: его время получает тот, кто ждёт', async () => {
        const behindVisit = await expected.innerText();
        await open(owner, '/dashboard/bookings');
        await owner.getByRole('tab', { name: 'Живая очередь' }).click();
        await expect(board.getByTestId('walk-in-by-time')).toContainText('Сейчас по записи: E2E По записи');
        await shots(owner, '5-board');
        await board.getByTestId('walk-in-by-time').getByRole('button', { name: 'Не пришёл' }).click();
        await expect(board.getByTestId('walk-in-by-time')).toHaveCount(0);
        await expect(expected).not.toHaveText(behindVisit, POLL);
        await expect(headline).toHaveText('Мастер свободен, проходите');
    });

    await test.step('второго человека добавляют на стойке, первого зовут', async () => {
        await owner.getByTestId('walk-in-add-open').click();
        const form = owner.getByTestId('walk-in-add-form');
        await form.getByLabel(/^Стрижка/).check();
        await form.getByText('Имя и телефон').click();
        await form.getByLabel('Имя', { exact: true }).fill('E2E Второй');
        await form.getByLabel('Телефон', { exact: true }).fill('700000612');
        await form.getByTestId('walk-in-add-submit').click();
        await expect(board.getByTestId('walk-in-entry')).toHaveCount(2);
        await board.getByTestId('walk-in-call-next').click();
        await expect(board.getByText('Позвали', { exact: true })).toBeVisible();
        await expect(board.getByTestId('walk-in-call-aloud')).toHaveText('Сообщение клиенту не придёт: позовите голосом или позвоните.');
        await shots(owner, '6-board-called');
        await expect(headline).toHaveText('Мастер готов — подходите', POLL);
        await shots(client, '7-called');
    });

    const own = master.getByTestId('staff-queue');
    await test.step('мастер начинает, заканчивает и зовёт следующего одним нажатием', async () => {
        await open(master, '/staff');
        await own.getByRole('button', { name: 'Начать: E2E Без записи' }).click();
        await expect(headline).toHaveText('У мастера', POLL);
        await shots(master, '8-staff');
        await own.getByRole('button', { name: 'Готово, следующий' }).click();
        await expect(own.getByRole('button', { name: 'Не подошёл: E2E Второй' })).toBeVisible();
        await expect(client.getByTestId('my-queue-closed')).toHaveText('Визит завершён. Спасибо, что пришли!', POLL);
    });

    await test.step('не подошёл, вернулся в течение часа', async () => {
        await own.getByRole('button', { name: 'Не подошёл: E2E Второй' }).click();
        await expect(own.getByText(/^Можно вернуть до \d\d:\d\d$/)).toBeVisible();
        await shots(master, '9-staff-skipped');
        await own.getByRole('button', { name: 'Вернуть в очередь: E2E Второй' }).click();
        await expect(own.getByRole('button', { name: 'Позвать следующего' })).toBeVisible();
        expect((await tickets()).map(({ status }) => status)).toEqual(['done', 'waiting']);
    });

    await test.step('в списке записей видно, кто пришёл из очереди', async () => {
        await owner.getByRole('tab', { name: 'Все записи' }).click();
        await expect(owner.getByTestId('booking-walk-in').filter({ visible: true })).toHaveCount(2);
        await shots(owner, '10-list');
    });

    let laterId = '';
    await test.step('закрывая смену, мастер видит, кто ещё впереди', async () => {
        const start = Math.ceil(Date.now() / 60_000) * 60_000 + 40 * 60_000;
        const { data: visit } = await salon.admin.from('bookings').select('branch_id, service_id').eq('id', salon.visitId).single().throwOnError();
        const { data: later } = await salon.admin.from('bookings').insert({
            ...visit, biz_id: salon.bizId, staff_id: salon.staffId, client_name: 'E2E Позже', client_phone: '+996700000613', status: 'confirmed', source: 'dashboard',
            start_at: new Date(start).toISOString(), end_at: new Date(start + 30 * 60_000).toISOString(),
        }).select('id').single().throwOnError();
        laterId = later.id;
        await expectDay(businessDate(0), true);
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await master.getByRole('button', { name: 'Закрыть смену' }).click();
        const at = new Date(start + 6 * 3_600_000).toISOString().slice(11, 16);
        await expect(master.getByRole('dialog')).toContainText('Новые клиенты уже не смогут записаться к вам на сегодня.');
        await expect(master.getByRole('dialog')).toContainText('В очереди 1 человек: с закрытием смены его место отменится.');
        await expect(master.getByRole('dialog')).toContainText(`Впереди ещё 1 запись, ближайшая в ${at}`);
        await shots(master, '11-close');
        await master.getByRole('dialog').getByRole('button', { name: 'Не закрывать' }).click();
        await confirmShiftClose(master);
        await expect(master.getByText('Закрыта', { exact: true })).toBeVisible();
        expect((await tickets()).map(({ status, close_reason }) => [status, close_reason])).toEqual([['done', null], ['expired', 'shift_closed']]);
    });

    await test.step('смена закрыта: на сегодня клиент уже не запишется, а запись на время осталась', async () => {
        await expectDay(businessDate(0), false);
        await expectDay(businessDate(1), true);
        await shots(client, '12-days');
        const { data } = await salon.admin.from('bookings').select('status').eq('id', laterId).single().throwOnError();
        expect(data.status).toBe('confirmed');
    });

    for (const page of [owner, master, client]) await page.context().close();
});
