/**
 * E2E: путь нового салона с телефона, от заявки до первого клиента.
 * - человек без имени в профиле подаёт заявку, администратор платформы её одобряет, кабинет открывается в том же аккаунте;
 * - главная ведёт по шагам: филиал сразу с часами, услуга, мастер сразу с услугами и графиком; после каждого сохранения подсказка
 *   ведёт дальше, а в конце «Готово! Клиенты могут записаться» и ссылка;
 * - ссылку мастера открыл не тот человек: владелец видит чужой аккаунт на карточке и отключает его, тот больше не входит;
 * - мастер принимает приглашение по новой ссылке со своего телефона; второй человек по той же ссылке не войдёт;
 * - мастер показывает QR на своём телефоне, такой же есть у владельца на карточке;
 * - клиент по этому коду попадает к мастеру и записывается; владелец и мастер видят его запись и звонят ему, а не в салон.
 *
 * Свой салон и свои аккаунты на каждый запуск. E2E_SHOTS_DIR=<dir>: экраны 375 px.
 */
import { createSessionCookies } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Locator, type Page } from './fixtures';
import { businessDate, completeGuestBooking, expectBookingCreated, expectBookingStep, pickStripDay, reviewBooking, submitBooking } from './flows';
import { serviceClient } from './ownSalon';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('new-salon.spec.ts', ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'E2E_TEST_SUPER_ADMIN_EMAIL']);

test.describe.configure({ mode: 'serial', timeout: 420_000 });

/** `next dev` compiles a page at the first visit. */
const FIRST = { timeout: 60_000 };

async function phoneOf(browser: Browser, email?: string): Promise<Page> {
    const context = await browser.newContext({ baseURL: getBaseUrl(), viewport: { width: 375, height: 812 }, hasTouch: true });
    if (email) await context.addCookies(await createSessionCookies(email));
    return context.newPage();
}

async function open(page: Page, path: string): Promise<void> {
    await page.goto(path);
    await waitForHydration(page);
}

async function shot(page: Page, name: string): Promise<void> {
    if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/new-salon-${name}.png`, fullPage: true });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide, `${name}: шире экрана`).toBeLessThanOrEqual(0);
}

test('новый салон: заявка, филиал, услуга, мастер по ссылке, первый клиент', async ({ browser }) => {
    const admin = serviceClient();
    const run = String(Date.now());
    const digits = run.slice(-6);
    const name = `E2E Новый салон ${run}`;
    const ownerPhone = `+996555${digits}`;
    const clientPhone = `+996700${digits}`;
    const account = async (person: string) => {
        const email = `e2e-new-${person}-${run}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        return { email, id: data.user.id };
    };
    const [ownerAccount, masterAccount, otherAccount] = [await account('owner'), await account('master'), await account('other')];
    // A fresh local database has no categories; the form offers what is there.
    const { data: categories } = await admin.from('categories').select('id').eq('slug', 'barbershop').eq('is_active', true);
    if (!categories?.length) {
        const { error } = await admin.from('categories').insert({ slug: 'barbershop', name_ru: 'Барбершоп', is_active: true });
        if (error) throw new Error(`E2E categories: ${error.message}`);
    }
    const business = async () => {
        const { data, error } = await admin.from('businesses').select('id, slug').eq('owner_id', ownerAccount.id).single();
        if (error) throw new Error(`E2E businesses: ${error.message}`);
        return data as { id: string; slug: string };
    };

    const owner = await phoneOf(browser, ownerAccount.email);
    /** «Готово. Следующий шаг: …» over the page after a save; its button leads on. */
    const guide = owner.getByTestId('launch-guide');
    const followTo = async (step: string, button: string) => {
        await expect(guide).toContainText(`Готово. Следующий шаг: ${step}`, FIRST);
        await guide.getByRole('link', { name: button }).click();
    };
    const save = async (form: Page | Locator, button: string) => form.getByRole('button', { name: button, exact: true }).click();

    await test.step('заявка: четыре ответа и понятное «что дальше»', async () => {
        await open(owner, '/business/apply');
        await owner.getByLabel('Название бизнеса').fill(name, FIRST);
        await owner.getByLabel('Вид услуг').selectOption('barbershop');
        await owner.getByLabel('Ваше имя').fill('Гульмира Е2Е');
        await owner.getByLabel('Телефон').fill(ownerPhone);
        await save(owner, 'Отправить заявку');
        await expect(owner.getByTestId('application-status-pending')).toContainText('Заявка отправлена', FIRST);
        await shot(owner, '1-application');
        // The profile was empty: the application has filled it, and nobody asks for the same twice.
        const { data } = await admin.from('profiles').select('full_name, phone').eq('id', ownerAccount.id).single();
        expect(data).toEqual({ full_name: 'Гульмира Е2Е', phone: ownerPhone });
    });

    await test.step('администратор платформы видит, кто ждёт, и подключает', async () => {
        const platform = await phoneOf(browser, readRequiredEnv('E2E_TEST_SUPER_ADMIN_EMAIL'));
        await open(platform, '/admin');
        await expect(platform.getByTestId('admin-waiting')).toBeVisible(FIRST);
        await open(platform, '/admin/business-applications');
        const approve = platform.getByRole('button', { name: 'Одобрить и создать бизнес' });
        // The business exists a moment before the application is marked: the next step needs the whole answer.
        const answered = platform.waitForResponse((response) => /\/business-applications\/[^/]+\/status$/.test(response.url()), FIRST);
        // The innermost block with this name and its own button: the card of this application.
        await platform.locator('div').filter({ has: platform.getByRole('heading', { name, exact: true }) }).filter({ has: approve }).last()
            .getByRole('button', { name: 'Одобрить и создать бизнес' }).click(FIRST);
        expect((await answered).ok()).toBe(true);
        await expect.poll(async () => (await admin.from('businesses').select('id').eq('owner_id', ownerAccount.id)).data?.length, FIRST).toBe(1);
        await platform.context().close();
    });

    await test.step('кабинет открывается и показывает один следующий шаг', async () => {
        await open(owner, '/business/apply');
        await expect(owner.getByTestId('application-status-approved')).toBeVisible(FIRST);
        // A person with one business may apply for the next: an empty form, not the former answers.
        await owner.getByRole('button', { name: 'Подключить ещё один бизнес' }).click();
        await expect(owner.getByLabel('Название бизнеса')).toHaveValue('', FIRST);
        await shot(owner, '1-another');
        await open(owner, '/business/apply');
        await owner.getByRole('link', { name: 'Открыть кабинет' }).click();
        const steps = owner.getByTestId('launch-checklist');
        await expect(steps).toHaveAttribute('data-stage', 'setup', FIRST);
        await expect(steps.locator('[aria-current="step"]')).toHaveAttribute('data-testid', 'launch-step-branch');
        await shot(owner, '2-home');
        await steps.getByRole('link', { name: 'Добавить филиал' }).click();
    });

    await test.step('филиал вместе с часами, услуга, мастер вместе с услугами и графиком', async () => {
        await owner.getByLabel('Название', { exact: true }).fill('Центр', FIRST);
        await owner.getByLabel('Адрес', { exact: true }).fill('ул. Ленина, 205');
        await save(owner, 'Сохранить');
        await followTo('Услуги', 'Добавить услугу');

        // The form of the branch has a «Название» too, and stands until the next page comes.
        await expect(owner.getByRole('heading', { level: 1, name: 'Новая услуга' })).toBeVisible(FIRST);
        await owner.getByLabel('Название', { exact: true }).fill('Стрижка', FIRST);
        await owner.getByLabel('Цена, сом').fill('500');
        await save(owner, 'Сохранить');
        await followTo('Мастера', 'Добавить мастера');

        const form = owner.getByTestId('staff-new-by-name');
        await form.getByLabel('Имя', { exact: true }).fill('Чолпон Е2Е', FIRST);
        await expect(form.getByRole('checkbox', { name: /^Стрижка/ })).toBeChecked();
        await expect(form.getByRole('checkbox', { name: /^График как у филиала/ })).toBeChecked();
        await save(form, 'Добавить мастера');
        await expect(guide).toContainText('Готово! Клиенты могут записаться', FIRST);
        await shot(owner, '3-master-added');
        await guide.getByRole('link', { name: 'Показать ссылку' }).click();
        const { slug } = await business();
        await expect(owner.getByTestId('booking-link-card')).toContainText(`/b/${slug}`, FIRST);
        await expect(owner.getByTestId('launch-checklist')).not.toHaveAttribute('data-stage', 'setup');
        await shot(owner, '4-link');
    });

    const access = owner.getByTestId('staff-access');
    /** A new link of the master's card: only the token, the link itself is made for the public address of the site. */
    const invite = async () => {
        await access.getByRole('button', { name: 'Пригласить по ссылке' }).click(FIRST);
        const message = new URL(await access.getByRole('link', { name: 'Отправить в WhatsApp' }).getAttribute('href', FIRST) ?? '').searchParams.get('text') ?? '';
        const token = /\/invite(#\S+)/.exec(message)?.[1] ?? '';
        expect(token.length).toBeGreaterThan(30);
        return token;
    };
    const accept = async (person: Page, token: string) => {
        await open(person, `/invite${token}`);
        const page = person.getByTestId('staff-invite');
        await expect(page).toContainText(`«${name}» приглашает вас работать мастером.`, FIRST);
        await expect(page).toContainText('Чолпон Е2Е · Центр');
        await shot(person, '6-offer');
        await page.getByRole('button', { name: 'Принять' }).click();
        await page.getByRole('link', { name: 'Открыть мой кабинет' }).click(FIRST);
        await expect(person).toHaveURL(/\/staff$/, FIRST);
        await expect(person.getByRole('heading', { name: 'Нет доступа к кабинету сотрудника' })).toHaveCount(0);
    };
    /** Where a camera leads from «Показать QR»: the code is drawn for the public address of the site. */
    const codeOf = async (person: Page, title: string) => {
        await person.getByTestId('show-qr').click(FIRST);
        const code = person.getByRole('dialog', { name: title });
        const address = new URL(await code.getByTestId('qr-url').textContent(FIRST) ?? '');
        await expect(code.getByRole('img', { name: 'QR-код: Чолпон Е2Е' })).toBeVisible();
        return address.pathname + address.search;
    };
    const accountOfCard = async () => (await admin.from('staff').select('user_id').eq('biz_id', (await business()).id).single()).data?.user_id;
    const other = await phoneOf(browser, otherAccount.email);

    await test.step('ссылку открыл не тот человек: владелец видит это и отключает его аккаунт', async () => {
        await open(owner, '/dashboard/staff');
        const row = owner.getByTestId('staff-list').getByRole('link', { name: /Чолпон Е2Е/ });
        await expect(row).toContainText('Нет входа в Kelchi', FIRST);
        await row.click();
        const token = await invite();
        await shot(owner, '5-invitation');
        await accept(other, token);
        expect(await accountOfCard()).toBe(otherAccount.id);

        await owner.reload();
        await waitForHydration(owner);
        await expect(access).toContainText('Аккаунт: e2•••@kezek.test', FIRST);
        await shot(owner, '6-other-account');
        await access.getByRole('button', { name: 'Отключить аккаунт' }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Отключить аккаунт' }).click();
        await expect(access).toContainText('Аккаунт отключён.', FIRST);
        expect(await accountOfCard()).toBeNull();
        await open(other, '/staff');
        await expect(other.getByRole('heading', { name: 'Нет доступа к кабинету сотрудника' })).toBeVisible(FIRST);
    });

    let code = '';
    await test.step('мастер входит по новой ссылке со своего телефона и открывает свой QR', async () => {
        const token = await invite();
        const master = await phoneOf(browser, masterAccount.email);
        await accept(master, token);
        code = await codeOf(master, 'Ваш QR-код');
        await shot(master, '7-qr');
        await master.context().close();

        // The link was for one person.
        await open(other, `/invite${token}`);
        await expect(other.getByTestId('staff-invite').getByRole('alert')).toBeVisible(FIRST);
        await expect(other.getByRole('button', { name: 'Принять' })).toHaveCount(0);
        await other.context().close();
        expect(await accountOfCard()).toBe(masterAccount.id);
        expect(await codeOf(owner, 'QR-код для записи')).toBe(code);
        expect(code).toContain(`/b/${(await business()).slug}?staff=`);
    });

    await test.step('первый клиент приходит по QR мастера и записывается, его видят владелец и мастер', async () => {
        const guest = await phoneOf(browser);
        // The page of the salon and its free days are kept for a short time: the salon has just been filled.
        await expect(async () => {
            await open(guest, code);
            await expect(guest.getByText('Мастер: Чолпон Е2Е')).toBeVisible({ timeout: 10_000 });
            const row = guest.getByRole('checkbox', { name: /^Стрижка/ });
            await expect(row).toBeVisible({ timeout: 10_000 });
            if (await row.getAttribute('aria-checked') !== 'true') await row.click();
            await guest.getByTestId('choose-time').click();
            await expectBookingStep(guest, 'Время');
            await pickStripDay(guest, businessDate(1));
            await expect(guest.getByTestId('time-slot').first()).toBeVisible({ timeout: 15_000 });
        }).toPass({ timeout: 120_000 });
        await reviewBooking(guest, guest.getByTestId('time-slot').first());
        await submitBooking(guest);
        await completeGuestBooking(guest, 'Нургуль Е2Е', clientPhone);
        const id = await expectBookingCreated(guest);
        await shot(guest, '8-client');
        await guest.context().close();

        await open(owner, `/booking/${id}`);
        await expect(owner.getByTestId('booking-details-client')).toContainText('Нургуль Е2Е', FIRST);
        await expect(owner.getByRole('navigation', { name: 'Связаться с клиентом' }).getByRole('link', { name: 'Позвонить' })).toHaveAttribute('href', `tel:${clientPhone}`);
        await owner.getByTestId('booking-team-list').click();
        await expect(owner).toHaveURL(/\/dashboard\/bookings$/, FIRST);

        const master = await phoneOf(browser, masterAccount.email);
        await open(master, '/staff/bookings');
        await expect(master.getByText('Нургуль Е2Е').first()).toBeVisible(FIRST);
        await shot(master, '9-master');
        await master.context().close();
    });
    await owner.context().close();
});
