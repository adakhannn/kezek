/**
 * E2E: подарочный сертификат на сумму (docs/GIFT_CERTIFICATES.md).
 * - владелец продаёт на 2 000, гость без входа видит остаток по QR;
 * - мастер открывает тот же QR и списывает: услуга дешевле остатка, потом дороже (гость доплачивает);
 * - владелец видит, куда потрачен; потерянный выпускает заново; остаток возвращает; отчёт и касса это показывают.
 *
 * Свой салон, владелец и мастер на каждый запуск.
 */
import { expect, test, type Page } from './fixtures';
import { addShiftClient, confirmShiftClose, ensureShiftOpen } from './flows';
import { createOwnSalon, OWN_SALON_ENV, openPage as open, pageOf } from './ownSalon';
import { getBaseUrl, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('gift-certificates.spec.ts', OWN_SALON_ENV);

/** Amounts are written with non-breaking spaces. */
const sum = (text: string) => new RegExp(text.replace(/ /g, '\\s'));

/** «Продать сертификат»: the window ends with the picture. Returns the path behind the QR. */
async function sell(owner: Page, pick: string, recipient: string): Promise<string> {
    await open(owner, '/dashboard/gift-certificates');
    await owner.getByTestId('certificate-new').click();
    const dialog = owner.getByRole('dialog');
    await dialog.getByRole('radio', { name: sum(pick) }).click();
    await dialog.getByLabel('Кому').fill(recipient);
    await dialog.getByTestId('certificate-sell').click();
    await expect(dialog.getByTestId('certificate-url')).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByRole('img', { name: sum(`Сертификат на ${pick}`) })).toBeVisible({ timeout: 30_000 });
    return new URL(((await dialog.getByTestId('certificate-url').textContent()) ?? '').trim()).pathname;
}

test('сертификат: продажа, QR гостя, списание по частям, новый код, возврат', async ({ browser }) => {
    test.setTimeout(420_000);
    const salon = await createOwnSalon({ tag: 'gift', name: 'E2E Салон подарков', master: 'E2E Мастер подарков', visitor: 'E2E Гость' });
    const owner = await pageOf(browser, salon.owner);
    const master = await pageOf(browser, salon.master);
    const guest = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();

    const path = await sell(owner, '2 000', 'Айгуль');
    expect(path).toMatch(/^\/g\/[0-9A-HJKMNP-TV-Z]{12}$/);

    await test.step('гость видит остаток и может записаться; кнопок команды у него нет', async () => {
        await open(guest, path);
        await expect(guest.getByTestId('certificate-page-left')).toHaveText(sum('2 000 сом'));
        await expect(guest.getByRole('link', { name: 'Записаться' })).toHaveAttribute('href', `/b/${salon.slug}`);
        await expect(guest.getByTestId('certificate-page-team')).toHaveCount(0);
    });

    await test.step('мастер списывает по QR: сначала часть, потом остаток с доплатой', async () => {
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await addShiftClient(master, { name: 'Первый визит', service: 'Стрижка', amount: 1500 });
        await addShiftClient(master, { name: 'Второй визит', service: 'Стрижка', amount: 900 });
        for (const [client, done, rest] of [['Первый визит', 'Списано 1 500 сом', 'Доплаты нет'], ['Второй визит', 'Списано 500 сом', 'Гость доплачивает 400 сом']]) {
            await open(master, path);
            await master.getByRole('link', { name: 'Списать в смене' }).click();
            await master.waitForURL(/gift=/, { waitUntil: 'commit' });
            await expect(async () => {
                await master.getByRole('button', { name: /^Клиенты/ }).first().click();
                await expect(master.getByText(client, { exact: true }).first()).toBeVisible({ timeout: 3_000 });
            }).toPass({ timeout: 45_000 });
            // The newest line is the first.
            await master.getByRole('button', { name: 'Редактировать' }).nth(client === 'Второй визит' ? 0 : 1).click();
            const line = master.getByTestId('line-certificate');
            await line.getByRole('button', { name: 'Списать', exact: true }).click();
            await expect(line).toContainText(sum(done), { timeout: 30_000 });
            await expect(line).toContainText(sum(rest));
        }
        await open(guest, path);
        await expect(guest.getByText('Сертификат использован полностью.')).toBeVisible();
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await confirmShiftClose(master);
        await expect(master.getByText('Закрыта', { exact: true })).toBeVisible({ timeout: 20_000 });
    });

    await test.step('владелец: потраченный, потерянный и возвращённый', async () => {
        const lost = await sell(owner, '1 000', 'Нурай');
        await owner.keyboard.press('Escape');
        await owner.getByTestId('certificate-row').filter({ hasText: 'Нурай' }).click();
        const card = owner.getByTestId('certificate-card');
        await card.getByRole('button', { name: 'Потерян' }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Выпустить новый' }).click();
        await expect(owner.getByText('Новый сертификат готов, старый не действует.')).toBeVisible({ timeout: 30_000 });
        await open(guest, lost);
        await expect(guest.getByText('Такого сертификата нет')).toBeVisible();
        await card.getByRole('button', { name: 'Вернуть деньги' }).click();
        await owner.getByLabel('Причина').fill('Передумали');
        await owner.getByRole('button', { name: 'Записать возврат' }).click();
        await expect(owner.getByText(sum('Отдайте гостю 1 000 сом'))).toBeVisible({ timeout: 30_000 });
        await open(owner, '/dashboard/gift-certificates');
        await owner.getByRole('radio', { name: 'Закончились' }).click();
        await owner.getByTestId('certificate-row').filter({ hasText: 'Айгуль' }).click();
        await expect(card).toContainText(sum('1 500 сом'), { timeout: 30_000 });
        await expect(card).toContainText('E2E Мастер подарков');
    });

    await test.step('отчёт и касса: продажа отдельно от выручки', async () => {
        await open(owner, '/dashboard/finance');
        await expect(owner.getByTestId('finance-certificates')).toContainText(sum('3 000 сом'), { timeout: 45_000 });
        await expect(owner.getByTestId('cash-certificate-line').first()).toContainText(sum('2 000 сом'), { timeout: 45_000 });
    });
});
