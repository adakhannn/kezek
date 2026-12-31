import { listBusinessManagerUserIds } from '@/lib/businessManagerAccess';
import { planBookingNotifications } from '@/lib/notifications/BookingNotificationPlanner';
import type { BookingRow } from '@/lib/notifications/types';
import { listPushTokens } from '@/lib/pushTokens';

jest.mock('@/lib/businessManagerAccess', () => ({ listBusinessManagerUserIds: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/env', () => ({
    getEmailFrom: () => 'noreply@kezek.test', getSiteOrigin: () => 'https://kezek.test', getTimezone: () => 'Asia/Bishkek',
    getWhatsAppBookingTemplateName: () => 'kezek_booking_confirmed', getWhatsAppBookingTemplateLanguage: () => 'ru',
}));

/** What became of the last messages given to Meta: `sent` proves that WhatsApp delivers. */
let whatsApp: string | null = null;
const profiles: Record<string, Record<string, unknown>> = {};
const emails: Record<string, string[]> = {};
let notice: Record<string, unknown> | null;
const rpc = jest.fn(async (name: string) => name === 'booking_move_notice' ? { data: notice, error: null } : { data: null, error: null });
// Just enough of PostgREST for ParticipantDataService and planTeamDeliveries: filters by id / user_id.
const from = (table: string) => {
    let ids: string[] = [];
    const rows = () => table === 'profiles' ? ids.flatMap((id) => profiles[id] ? [{ id, ...profiles[id] }] : [])
        : table === 'user_notification_emails' ? ids.flatMap((id) => (emails[id] ?? []).map((email) => ({ user_id: id, email })))
        : table === 'booking_notification_deliveries' && whatsApp ? [{ status: whatsApp }] : [];
    const query = {
        select: () => query, not: () => query, gte: () => query, lte: () => query, order: () => query, limit: () => query,
        eq: (column: string, value: string) => { if (column === 'id' || column === 'user_id') ids = [value]; return query; },
        in: (_column: string, values: string[]) => { ids = values; return query; },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(done),
    };
    return query;
};
const admin = { rpc, from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@sign-in.kezek.test` } }, error: null }) } } } as never;

const booking = {
    id: 'booking-1', status: 'confirmed', start_at: '2034-01-02T06:00:00Z', end_at: '2034-01-02T07:00:00Z', created_at: '2034-01-01T05:00:00Z',
    notification_revision: 3, client_id: 'client', client_name: 'Нурия', client_phone: '+996555000111', client_email: null,
    services: { name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 60, price_from: 500, price_to: 500 },
    staff: { full_name: 'Бермет', email: 'bermet@card.kezek.test', phone: '+996555000222', user_id: 'new' },
    biz: { id: 'biz', name: 'Салон', owner_id: 'owner', tz: 'Asia/Bishkek', email_notify_to: ['desk@kezek.test'], address: null, phones: null, slug: 'salon' }, branches: null,
} as unknown as BookingRow;
const moved = (over: object = {}) => ({
    old_start_at: '2034-01-02T05:00:00Z', old_end_at: '2034-01-02T06:00:00Z', start_at: booking.start_at, end_at: booking.end_at,
    staff_changed: true, old_staff_name: 'Айгуль', new_staff_name: 'Бермет', reason_code: 'master_unavailable', reason_text: null, client_told: false,
    actor_id: 'manager', actor_role: 'manager', actor_name: 'Бек', old_master: { user_id: 'old', full_name: 'Айгуль', email: null },
    manager_ids: ['owner', 'manager', 'admin'], ...over,
});
const profile = (over: object = {}) => ({ full_name: 'Имя', preferred_locale: 'ru', notify_email: true, telegram_id: null, notify_telegram: true, telegram_verified: true, ...over });
const push = (user: string) => ({ user_id: user, token: `ExponentPushToken[${user}]`, updated_at: new Date().toISOString() });

type Sent = { to: string; title: string; text: string };
async function sent(): Promise<Sent[]> {
    return (await planBookingNotifications(admin, booking, 'confirm')).map(({ channel, payload }) => {
        const to = `${channel}:${[payload.to ?? payload.chat_id].flat().join()}`;
        const text = String(payload.text ?? payload.body ?? JSON.stringify(payload.template ?? ''));
        return { to, title: channel === 'push' ? String(payload.title) : channel === 'email' ? String(payload.subject) : text.split(':')[0], text };
    });
}

beforeEach(() => {
    whatsApp = null;
    for (const store of [profiles, emails]) for (const key of Object.keys(store)) delete store[key];
    for (const id of ['client', 'owner', 'manager', 'admin', 'old', 'new']) profiles[id] = profile();
    notice = moved();
    rpc.mockClear();
    jest.mocked(listBusinessManagerUserIds).mockResolvedValue(['owner', 'manager']);
    jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) => ['client', 'owner', 'manager', 'admin', 'old', 'new'].filter((id) => ids.includes(id)).map(push) as never);
});

test('one message a person, each with their own text; the manager who moved it gets none', async () => {
    const messages = await sent();
    expect(messages.map(({ to, title }) => [to, title])).toEqual([
        ['push:ExponentPushToken[client]', 'Салон перенёс вашу запись'],
        ['push:ExponentPushToken[new]', 'Вам передали запись'],
        ['push:ExponentPushToken[old]', 'Запись передали другому мастеру'],
        ['push:ExponentPushToken[owner]', 'Запись перенесена'],
        ['push:ExponentPushToken[admin]', 'Запись перенесена'],
    ]);
    const [client, , old, owner] = messages;
    expect(client.text).toContain('Салон · Стрижка · Бермет · 02.01.2034 12:00');
    expect(client.text).toContain('Было: 02.01.2034 11:00, Айгуль. Причина: Мастер не сможет принять. Если не подходит');
    expect(client.text).not.toContain('Бек');
    expect(old.text).toContain('Было: 02.01.2034 11:00. Кто перенёс: Бек, администратор');
    // The event keeps the retired key manager; it reads as the administrator.
    expect(owner.text).toContain('Кто перенёс: Бек, администратор');
});

test('the client hears once, by the first channel that reaches them; a letter has the new time in its calendar file', async () => {
    emails.client = ['client@kezek.test'];
    const own = async () => (await planBookingNotifications(admin, booking, 'confirm'))
        .filter(({ payload }) => ['client@kezek.test', '5', '996555000111', 'ExponentPushToken[client]'].includes(String([payload.to ?? payload.chat_id].flat()[0])));
    const contacts = { whatsapp_phone: '+996555000111', whatsapp_verified: true, notify_whatsapp: true, preferred_locale: 'ky' };
    profiles.client = profile({ telegram_id: 5, ...contacts });
    expect((await own()).map(({ channel }) => channel)).toEqual(['telegram']);
    profiles.client = profile(contacts);
    expect((await own()).map(({ channel }) => channel)).toEqual(['push']);
    profiles.client = profile({ preferred_locale: 'ky' });
    jest.mocked(listPushTokens).mockResolvedValue([]);
    const [letter, ...more] = await own();
    expect([letter.channel, more]).toEqual(['email', []]);
    expect(letter.payload.subject).toBe('Kelchi: Салон жазылууңузду жылдырды');
    const ics = Buffer.from((letter.payload.attachments as { content: string }[])[0].content, 'base64').toString();
    expect(ics).toContain('DTSTART:20340102T060000Z');
    expect(ics).toContain('SEQUENCE:3');
});

test('WhatsApp does not take the place of the letter: its template says nothing of the move and the reason', async () => {
    emails.client = ['client@kezek.test'];
    profiles.client = profile({ whatsapp_phone: '+996555000111', whatsapp_verified: true, notify_whatsapp: true });
    jest.mocked(listPushTokens).mockResolvedValue([]);
    whatsApp = 'sent';
    const own = async () => (await sent()).map(({ to }) => to).filter((to) => /996555000111|client@/.test(to));
    expect(await own()).toEqual(['whatsapp:996555000111', 'email:client@kezek.test']);
    // An ordinary confirmation: WhatsApp has proved itself, the letter is not needed.
    notice = null;
    expect(await own()).toEqual(['whatsapp:996555000111']);
});

test('a typed reason is escaped for Telegram; «клиент попросил» tells them to object', async () => {
    jest.mocked(listPushTokens).mockResolvedValue([]);
    profiles.client = profile({ telegram_id: 5 });
    notice = moved({ reason_code: 'other', reason_text: 'Ремонт <b>зала</b>', staff_changed: false, old_master: null });
    expect((await sent())[0].text).toContain('Ремонт &lt;b&gt;зала&lt;/b&gt;');
    notice = moved({ reason_code: 'client_asked' });
    const [client] = await sent();
    expect(client.title).toBe('Ваша запись перенесена');
    expect(client.text).toContain('Если вы не просили, напишите салону.');
    expect(client.text).not.toContain('Причина');
});

test('another master at the same time, and a move of the same master, read as such', async () => {
    notice = moved({ old_start_at: booking.start_at, old_end_at: booking.end_at, client_told: true });
    let messages = await sent();
    expect(messages.map(({ title }) => title)).toEqual(['Вас примет другой мастер', 'Вам передали запись', 'Запись передали другому мастеру', 'Запись передали другому мастеру', 'Запись передали другому мастеру']);
    expect(messages[0].text).toContain('Было: Айгуль.');
    expect(messages[3].text).toContain('Клиента предупредили сами.');
    notice = moved({ staff_changed: false, old_master: null });
    messages = await sent();
    expect(messages.map(({ to, title }) => [to, title]).slice(1, 3)).toEqual([['push:ExponentPushToken[new]', 'Запись перенесена'], ['push:ExponentPushToken[owner]', 'Запись перенесена']]);
});

test('a master who is also a manager, or the one who moved it, or the client, is written to once and as that person', async () => {
    notice = moved({ manager_ids: ['owner', 'new', 'old'], actor_id: 'old' });
    expect((await sent()).map(({ to }) => to)).toEqual(['push:ExponentPushToken[client]', 'push:ExponentPushToken[new]', 'push:ExponentPushToken[owner]']);
    notice = moved({ manager_ids: ['owner', 'client'] });
    expect((await sent()).filter(({ to }) => to.includes('[client]')).map(({ title }) => title)).toEqual(['Салон перенёс вашу запись']);
});

test('Telegram before the app; an app not opened for two months gets the push and a letter beside it', async () => {
    profiles.new = profile({ telegram_id: 7 });
    emails.admin = ['admin@kezek.test'];
    const old = new Date(Date.now() - 61 * 86_400_000).toISOString();
    jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) => ['new', 'owner', 'admin'].filter((id) => ids.includes(id)).map((id) => id === 'admin' ? { ...push(id), updated_at: old } : push(id)) as never);
    notice = moved({ old_master: null });
    expect((await sent()).map(({ to }) => to)).toEqual(['telegram:7', 'push:ExponentPushToken[owner]', 'push:ExponentPushToken[admin]', 'email:admin@kezek.test']);
});

test('without the app: Telegram, else e-mail, the card of a master without an account, else the addresses of the business', async () => {
    jest.mocked(listPushTokens).mockResolvedValue([]);
    profiles.new = profile({ telegram_id: 7 });
    emails.admin = ['admin@kezek.test'];
    notice = moved({ old_master: { user_id: null, full_name: 'Айгуль', email: 'aigul@card.kezek.test' } });
    expect((await sent()).map(({ to }) => to)).toEqual(['telegram:7', 'email:aigul@card.kezek.test', 'email:owner@sign-in.kezek.test', 'email:admin@kezek.test']);
    notice = moved({ old_master: null, manager_ids: ['manager'], staff_changed: false });
    profiles.new = profile({ notify_email: false });
    expect((await sent()).map(({ to, title }) => [to, title])).toEqual([['email:desk@kezek.test', 'Kelchi: Запись перенесена']]);
});

test('nobody of the team is written to over WhatsApp, a new master with nothing but a phone neither: the managers know', async () => {
    const only = { ...booking, staff: { full_name: 'Бермет', email: null, phone: '+996555000222', user_id: null } } as unknown as BookingRow;
    for (const id of ['owner', 'admin']) profiles[id] = profile({ whatsapp_phone: '+996555000333', whatsapp_verified: true, notify_whatsapp: true });
    const plan = await planBookingNotifications(admin, only, 'confirm');
    expect(plan.map(({ channel, payload }) => [channel, payload.to])).toEqual(['client', 'old', 'owner', 'admin'].map((id) => ['push', `ExponentPushToken[${id}]`]));
});

test('not a move: the ordinary confirmation; a failed read is a failed preparation', async () => {
    notice = null;
    expect((await sent()).find(({ to }) => to.includes('[client]'))?.title).toBe('Запись подтверждена');
    const failure = { message: 'offline' };
    rpc.mockResolvedValueOnce({ data: null, error: failure } as never);
    await expect(planBookingNotifications(admin, booking, 'confirm')).rejects.toBe(failure);
});

test('an administrator of the branch reads the move without the number of the client and the price', async () => {
    jest.mocked(listPushTokens).mockResolvedValue([]);
    for (const id of ['owner', 'admin']) emails[id] = [`${id}@kezek.test`];
    const messages = await sent();
    const to = (user: string) => messages.find((message) => message.to === `email:${user}@kezek.test`)!.text;
    expect(to('owner')).toContain('+996555000111');
    expect(to('admin')).toContain('Имя: Имя');
    expect(to('admin')).not.toMatch(/996555000111|\b500\b/);
    // Who manages is not guessed: a failed read is a failed preparation, and the event is tried again.
    jest.mocked(listBusinessManagerUserIds).mockRejectedValueOnce(new Error('down'));
    await expect(sent()).rejects.toThrow('down');
});
