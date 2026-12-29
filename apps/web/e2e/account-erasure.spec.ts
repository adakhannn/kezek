/**
 * E2E: удаление человека платформой в /admin/users (docs/api/ADMIN_API.md, ENG-31; DATA_RETENTION.md, «Что уходит с аккаунтом»).
 * - пока впереди есть запись, панель просит сначала её отменить, и ничего не стирается;
 * - потом аккаунт удаляется, а у бизнеса остаются записи без имени, телефона и пожелания, без отзыва и без заметок о человеке.
 *
 * Аккаунт удаляет настоящая служба входа под своей ролью базы (supabase_auth_admin): именно она запускает триггер
 * commit_user_lifecycle, а с ним весь список private.forget_account. Проверка базы (scripts/sql/probe-personal-data-periods.sql)
 * делает то же от имени postgres.
 */
import { expect, test, type Page } from './fixtures';
import { createOwnSalon, openPage, OWN_SALON_ENV, pageOf, type OwnSalon } from './ownSalon';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('account-erasure.spec.ts', [...OWN_SALON_ENV, 'E2E_TEST_SUPER_ADMIN_EMAIL']);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Noon in Bishkek (UTC+6) so many days from today: the salon closes at 23:59, a visit made late in the evening would not fit. */
const noon = (days: number) => (Math.floor((Date.now() + 6 * HOUR) / DAY) + days) * DAY + 6 * HOUR;
const NAME = 'E2E Уходящий клиент';
const PHONE = '+996700000303';

/** A person known to one salon: a finished visit with a review and a note about them, and a visit ahead. */
async function createPerson({ admin, bizId, staffId, visitId }: OwnSalon) {
    const { data: made, error: madeError } = await admin.auth.admin.createUser({
        email: `e2e-erasure-person-${Date.now()}@kezek.test`, email_confirm: true, user_metadata: { full_name: NAME },
    });
    if (madeError || !made.user) throw new Error(`E2E account: ${madeError?.message}`);
    const person = made.user.id;
    const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
        const { data, error } = await admin.from(table).insert(row).select('id').single();
        if (error) throw new Error(`E2E ${table}: ${error.message}`);
        return String(data.id);
    };
    const { data: place, error: placeError } = await admin.from('bookings').select('branch_id, service_id').eq('id', visitId).single();
    if (placeError) throw new Error(`E2E bookings: ${placeError.message}`);
    const visit = (start: number, status: string) => insert('bookings', {
        ...place, biz_id: bizId, staff_id: staffId, client_id: person, client_name: NAME, client_phone: PHONE, client_note: 'E2E Пожелание', status,
        start_at: new Date(start).toISOString(), end_at: new Date(start + 30 * 60_000).toISOString(), source: 'web',
    });
    const past = await visit(noon(-40), 'paid');
    const ahead = await visit(noon(2), 'confirmed');
    await insert('reviews', { booking_id: past, client_id: person, rating: 5, comment: 'E2E Отзыв' });
    const { data: salon, error: salonError } = await admin.from('businesses').select('owner_id').eq('id', bizId).single();
    if (salonError) throw new Error(`E2E businesses: ${salonError.message}`);
    const card = await insert('business_clients', { biz_id: bizId, client_id: person });
    await insert('business_client_notes', { biz_id: bizId, business_client_id: card, body: 'E2E Заметка', author_user_id: salon.owner_id });

    /** What the salon and the platform still hold about the person. */
    const state = async () => {
        const [account, visits, reviews, notes] = await Promise.all([
            admin.auth.admin.getUserById(person),
            admin.from('bookings').select('client_id, client_name, client_phone, client_note').in('id', [past, ahead]).order('start_at'),
            admin.from('reviews').select('id').eq('booking_id', past),
            admin.from('business_client_notes').select('id').eq('business_client_id', card),
        ]);
        if (visits.error || reviews.error || notes.error) throw new Error('E2E state was not read');
        return { account: Boolean(account.data.user), visits: visits.data, reviews: reviews.data.length, notes: notes.data.length };
    };
    return { person, ahead, state };
}

async function pressDelete(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Удалить пользователя', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
}

test('удаление человека платформой: сначала отмена будущей записи, потом стирается всё личное', async ({ browser }) => {
    test.setTimeout(240_000);
    const salon = await createOwnSalon({ tag: 'erasure', name: 'E2E Салон удаления', master: 'E2E Мастер удаления', visitor: 'E2E Другой гость' });
    const { person, ahead, state } = await createPerson(salon);
    const known = { client_id: person, client_name: NAME, client_phone: PHONE, client_note: 'E2E Пожелание' };
    const platform = await pageOf(browser, readRequiredEnv('E2E_TEST_SUPER_ADMIN_EMAIL'));

    await test.step('впереди запись: панель объясняет, что делать, и ничего не стирает', async () => {
        await openPage(platform, `/admin/users/${person}`);
        await pressDelete(platform);
        await expect(platform.getByText('У человека есть будущие записи. Сначала отмените их.')).toBeVisible({ timeout: 30_000 });
        expect(await state()).toEqual({ account: true, visits: [known, known], reviews: 1, notes: 1 });
    });

    await test.step('запись отменена: аккаунт удалён, записи бизнеса остались без личных данных', async () => {
        const { error } = await salon.admin.from('bookings').update({ status: 'cancelled' }).eq('id', ahead);
        expect(error).toBeNull();
        await pressDelete(platform);
        await expect(platform).toHaveURL(/\/admin\/users$/, { timeout: 60_000 });
        const forgotten = { client_id: null, client_name: 'Удалённый пользователь', client_phone: null, client_note: null };
        expect(await state()).toEqual({ account: false, visits: [forgotten, forgotten], reviews: 0, notes: 0 });
    });

    await test.step('чужая запись того же салона не тронута', async () => {
        const { data, error } = await salon.admin.from('bookings').select('client_name, client_phone').eq('id', salon.visitId).single();
        expect(error).toBeNull();
        expect(data).toEqual({ client_name: 'E2E Другой гость', client_phone: '+996700000301' });
    });
});
