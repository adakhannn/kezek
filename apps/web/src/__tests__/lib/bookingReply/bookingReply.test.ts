import { NextResponse } from 'next/server';

import { isMyBookingsText } from '@/lib/bookingChat/text';
import { bookingListText, bookingRows, type ReplyBooking } from '@/lib/bookingReply/bookings';
import { bookingButtonData, parseBookingButton, reminderKeyboard, type BookingStep } from '@/lib/bookingReply/buttons';
import { runBookingStep, type StepDeps } from '@/lib/bookingReply/steps';
import { handleBookingReplyUpdate } from '@/lib/bookingReply/webhook';
import { moveGuestBooking, rescheduleBooking } from '@/lib/bookingRescheduleService';
import { getServiceClient } from '@/lib/supabaseService';
import { answerTelegramCallbackQuery, editTelegramBotMessageText, sendTelegramBotMessage } from '@/lib/telegramBotApiService';

/* «Отменить» and «Перенести» under a reminder in Telegram (docs/BOOKING_CANCELLATION.md, «Кнопки под напоминанием»). */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/bookingRescheduleService', () => ({ rescheduleBooking: jest.fn(), moveGuestBooking: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/telegramBotApiService', () => ({
    answerTelegramCallbackQuery: jest.fn(async () => undefined), editTelegramBotMessageText: jest.fn(async () => undefined), sendTelegramBotMessage: jest.fn(async () => ({ message_id: 2 })),
}));

const ID = '0a0a0a0a-1111-4222-8333-444444444444';
const ACCOUNT = '00000000-0000-4000-8000-0000000000e1';
const STAFF = '00000000-0000-4000-8000-0000000000d1';
const BRANCH = '00000000-0000-4000-8000-0000000000b1';
const NOW = Date.parse('2026-12-22T06:00:00Z');
const booking: ReplyBooking = {
    id: ID, status: 'confirmed', source: 'web', start_at: '2026-12-23T04:00:00Z', end_at: '2026-12-23T05:00:00Z', biz_id: 'biz', branch_id: BRANCH, staff_id: STAFF,
    service: { name_ru: 'Стрижка', name_ky: null, name_en: 'Haircut' }, booking_services: [], staff: { full_name: 'Азамат' },
    biz: { name: 'Салон', tz: 'Asia/Bishkek', slug: 'salon', phones: ['+996555123456'] },
};

const GUEST = { guestHash: 'a'.repeat(64) };

function setup(row: Partial<ReplyBooking> | null = {}, made: string[] = [ID]) {
    const filters: unknown[][] = [];
    const q: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'is', 'in', 'order']) q[name] = (...args: unknown[]) => { filters.push(args); return q; };
    q.limit = async () => ({ data: made.map((id) => ({ booking_id: id })), error: null });
    q.maybeSingle = async () => ({ data: row && { ...booking, ...row }, error: null });
    const rpc = jest.fn(async (..._args: unknown[]): Promise<{ data: unknown; error: unknown }> => ({ data: { ok: true }, error: null }));
    // Free on 24 December at 10:00 and 11:30 (Bishkek, UTC+6).
    const slots = jest.fn(async (args: Record<string, unknown>) => ({ data: args.p_day === '2026-12-24' ? ['04:00', '05:30'].map((time) => `2026-12-24T${time}:00Z`) : [], error: null }));
    const ask = (name: string, args: Record<string, unknown>) => name === 'client_booking_move_starts' ? slots(args) : rpc(name, args);
    const deps = { admin: { from: () => q, rpc: ask }, origin: 'https://kezek.test', now: () => NOW } as unknown as StepDeps;
    const run = (step: BookingStep, arg: string | null = null, owner: Parameters<typeof runBookingStep>[1] = { accountId: ACCOUNT }) => runBookingStep(deps, owner, { step, bookingId: ID, arg }, 'ru');
    return { run, rpc, slots, filters };
}
const datas = (reply: { keyboard: Array<Array<{ callback_data: string }>> }) => reply.keyboard.flat().map((item) => item.callback_data.replace(/^kb2:(.):[0-9a-f]{32}/, '$1').replace(/:ru$/, ''));

beforeEach(() => jest.clearAllMocks());

test('a button carries the booking in Telegram\'s 64 bytes and is read back', () => {
    const data = bookingButtonData('p', ID, '202612241000', 'ky');
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    expect(parseBookingButton(data)).toEqual({ step: 'p', bookingId: ID, arg: '202612241000', locale: 'ky' });
    expect(parseBookingButton(bookingButtonData('c', ID))).toEqual({ step: 'c', bookingId: ID, arg: null, locale: null });
    for (const bad of ['kb2:z:' + ID, 'kb2:c:123', 'kb1:c:' + ID, `${data}99999`]) expect(parseBookingButton(bad)).toBeNull();
    expect(reminderKeyboard(ID, true, 'ru').inline_keyboard.flat().map((item) => item.text)).toEqual(['Перенести', 'Отменить запись']);
    expect(reminderKeyboard(ID, false, 'ky').inline_keyboard).toHaveLength(1);
});

test('cancelling asks first, then cancels as the client', async () => {
    const { run, rpc, filters } = setup();
    const ask = await run('c');
    expect(ask.text).toContain('Отменить эту запись?');
    expect(ask.text).toContain('Стрижка');
    expect(datas(ask)).toEqual(['y', 'm:0', 'k']);
    expect(rpc).not.toHaveBeenCalled();
    expect(filters).toContainEqual(['client_id', ACCOUNT]);
    const done = await run('y');
    expect(rpc).toHaveBeenCalledWith('cancel_booking_by_client', { p_booking_id: ID, p_actor_id: ACCOUNT });
    expect(done.outcome).toBe('cancelled');
    expect(done.text).toContain('https://kezek.test/b/salon');
    expect(done.keyboard).toEqual([]);
    expect((await run('k')).outcome).toBe('kept');
});

test('what cannot be cancelled is explained with the phone of the business', async () => {
    const paid = setup();
    paid.rpc.mockResolvedValue({ data: null, error: { message: 'BOOKING_FINANCIAL_REVERSAL_REQUIRED' } });
    expect(await paid.run('y')).toMatchObject({ outcome: 'notPossible', text: expect.stringContaining('+996555123456') });
    // The branch the visit is in answers its own phone (docs/BUGS.md B-041).
    const branch = setup({ status: 'paid', branch: { contact_phone: '+996700000003', inherit_business_contacts: true } });
    expect((await branch.run('c')).text).toContain('+996700000003');
    paid.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(paid.run('y')).rejects.toBeTruthy();
    expect((await setup({ status: 'cancelled' }).run('y')).outcome).toBe('already');
    expect((await setup({ start_at: '2026-12-22T05:00:00Z' }).run('c')).outcome).toBe('started');
    expect((await setup({ status: 'paid' }).run('c')).outcome).toBe('notPossible');
    expect((await setup(null).run('y')).outcome).toBe('not_found');
    const nobody = setup();
    expect((await nobody.run('y', null, null)).outcome).toBe('not_found');
    expect(nobody.rpc).not.toHaveBeenCalled();
});

test('a place in the live queue is left after its time too: it has not begun until the master starts', async () => {
    const place = setup({ source: 'walk_in', start_at: '2026-12-22T05:00:00Z' });
    expect((await place.run('c')).text).toContain('Отменить эту запись?');
    expect((await place.run('y')).outcome).toBe('cancelled');
    // The database is the judge: a visit that is going on is refused there.
    place.rpc.mockResolvedValue({ data: null, error: { message: 'BOOKING_ALREADY_STARTED' } });
    expect((await place.run('y')).outcome).toBe('started');
});

test('moving: days with free time, times, a question, the move', async () => {
    const { run, slots } = setup();
    const days = await run('m');
    expect(datas(days)).toEqual(['d:20261224', 'm:14', 'k']);
    // The times are asked for the booking itself: it does not stand in its own way (docs/BUGS.md B-047).
    expect(slots).toHaveBeenCalledWith({ p_booking_id: ID, p_day: '2026-12-24' });
    expect(datas(await run('d', '20261224'))).toEqual(['t:202612241000', 't:202612241130', 'm:0', 'k']);
    const ask = await run('t', '202612241130');
    expect(ask.text).toContain('11:30');
    expect(datas(ask)).toEqual(['p:202612241130', 'd:20261224', 'k']);
    expect(rescheduleBooking).not.toHaveBeenCalled();
    jest.mocked(rescheduleBooking).mockResolvedValueOnce({ bookingId: ID, startAt: '2026-12-24T05:30:00Z', endAt: '2026-12-24T06:30:00Z' });
    const done = await run('p', '202612241130');
    expect(rescheduleBooking).toHaveBeenCalledWith(expect.anything(), { requestId: expect.any(String) }, { bookingId: ID, startAt: '2026-12-24T05:30:00Z' }, ACCOUNT);
    expect(done).toMatchObject({ outcome: 'moved', text: expect.stringContaining('11:30'), keyboard: [] });
});

test('a taken time shows the rest of the day, a repeated press is not a second move', async () => {
    const { run } = setup();
    expect((await run('p', '202612241500')).outcome).toBe('time_taken');
    expect(rescheduleBooking).not.toHaveBeenCalled();
    const answer = (error: string, status: number) => jest.mocked(rescheduleBooking).mockResolvedValueOnce(NextResponse.json({ error }, { status }));
    answer('booking_slot_unavailable', 409);
    expect((await run('p', '202612241000')).outcome).toBe('time_taken');
    answer('financial_reversal_required', 409);
    expect((await run('p', '202612241000')).outcome).toBe('notPossible');
    answer('service_unavailable', 503);
    expect((await run('p', '202612241000')).outcome).toBe('failed');
    jest.mocked(rescheduleBooking).mockClear();
    expect((await setup({ start_at: '2026-12-24T04:00:00Z' }).run('p', '202612241000')).outcome).toBe('moved');
    expect(rescheduleBooking).not.toHaveBeenCalled();
    expect((await run('d', '20200101')).outcome).toBe('days');
});

test('a pending booking and a ticket of the queue have no move', async () => {
    for (const row of [{ status: 'hold' }, { source: 'walk_in' }]) {
        const { run } = setup(row);
        expect(datas(await run('c'))).toEqual(['y', 'k']);
        expect((await run('m')).outcome).toBe('notPossible');
    }
});

test('the list: one booking without its time on the buttons, several with it', () => {
    expect(bookingRows([booking], 'ru').flat().map((item) => item.title)).toEqual(['Перенести', 'Отменить запись']);
    const two = bookingRows([booking, { ...booking, status: 'hold' }], 'ru').flat().map((item) => item.title);
    expect(two).toHaveLength(3);
    expect(two.every((title) => title.includes('10:00'))).toBe(true);
    expect(bookingListText([booking], 'en')).toContain('Haircut');
});

test.each(['Отмена', 'отменить запись', 'перенесите мою запись!', 'не приду', 'Мои записи', 'cancel my booking', 'жокко чыгаруу', 'келе албайм'])('«%s» asks for the own bookings', (text) => {
    expect(isMyBookingsText(text)).toBe(true);
});
test.each(['нет', 'да', 'жок', 'стрижка завтра', 'можно отменить потом?', 'не надо'])('«%s» does not', (text) => {
    expect(isMyBookingsText(text)).toBe(false);
});

test('a guest cancels and moves the booking made in this chat, and no other', async () => {
    const { run, rpc, filters } = setup();
    expect((await run('y', null, GUEST)).outcome).toBe('cancelled');
    expect(rpc).toHaveBeenCalledWith('cancel_booking_by_chat_guest', { p_booking_id: ID, p_phone_hash: GUEST.guestHash });
    expect(filters).toEqual(expect.arrayContaining([['phone_hash', GUEST.guestHash], ['status', 'confirmed'], ['client_id', null]]));
    jest.mocked(moveGuestBooking).mockResolvedValueOnce({ bookingId: ID, startAt: '2026-12-24T05:30:00Z', endAt: '2026-12-24T06:30:00Z' });
    expect((await run('p', '202612241130', GUEST)).outcome).toBe('moved');
    expect(moveGuestBooking).toHaveBeenCalledWith(expect.anything(), { requestId: expect.any(String) }, { bookingId: ID, startAt: '2026-12-24T05:30:00Z' }, GUEST.guestHash);
    expect(rescheduleBooking).not.toHaveBeenCalled();
    const foreign = setup({}, []);
    expect((await foreign.run('y', null, GUEST)).outcome).toBe('not_found');
    expect(foreign.rpc).not.toHaveBeenCalled();
});

describe('the webhook', () => {
    const press = (data: string, extra: Record<string, unknown> = {}) => ({ callback_query: { id: 'cb', data, from: { id: 9001, language_code: 'en' }, message: { message_id: 7, chat: { id: 9001, type: 'private' } }, ...extra } });
    const tables = (profile: unknown) => jest.mocked(getServiceClient).mockReturnValue({
        from: (table: string) => {
            const q: Record<string, unknown> = {};
            for (const name of ['select', 'eq', 'is', 'order']) q[name] = () => q;
            q.limit = async () => ({ data: guestBookings.map((id) => ({ booking_id: id })), error: null });
            q.maybeSingle = async () => ({ data: table === 'profiles' ? profile : { ...booking, start_at: '2099-12-23T04:00:00Z' }, error: null });
            return q;
        },
        rpc: jest.fn(async () => ({ data: { ok: true }, error: null })),
    } as never);

    let guestBookings: string[] = [];
    beforeEach(() => { guestBookings = []; process.env.WHATSAPP_ASSISTANT_HASH_SECRET = 'x'.repeat(40); });

    test('other buttons are not ours', async () => {
        for (const data of ['kb1:c:x', 'kl1:ok:x', 'km1c:x']) expect(await handleBookingReplyUpdate(press(data))).toBe(false);
        expect(await handleBookingReplyUpdate({})).toBe(false);
        expect(answerTelegramCallbackQuery).not.toHaveBeenCalled();
    });

    test('the first press answers below the reminder, the next one changes the answer', async () => {
        tables({ id: ACCOUNT, preferred_locale: 'ru' });
        expect(await handleBookingReplyUpdate(press(bookingButtonData('c', ID)))).toBe(true);
        expect(sendTelegramBotMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: 9001, text: expect.stringContaining('Отменить эту запись?') }));
        await handleBookingReplyUpdate(press(bookingButtonData('y', ID)));
        expect(editTelegramBotMessageText).toHaveBeenCalledWith(expect.objectContaining({ messageId: 7, text: expect.stringContaining('Запись отменена') }));
    });

    test('an answer that is there already is not sent twice; one that cannot be changed is sent anew', async () => {
        tables({ id: ACCOUNT, preferred_locale: 'ru' });
        jest.mocked(editTelegramBotMessageText).mockRejectedValueOnce(new Error('Telegram API editMessageText failed: Bad Request: message is not modified'));
        await handleBookingReplyUpdate(press(bookingButtonData('k', ID)));
        expect(sendTelegramBotMessage).not.toHaveBeenCalled();
        jest.mocked(editTelegramBotMessageText).mockRejectedValueOnce(new Error('message to edit not found'));
        await handleBookingReplyUpdate(press(bookingButtonData('k', ID)));
        expect(sendTelegramBotMessage).toHaveBeenCalledTimes(1);
    });

    test('a button of the booking chat is answered in the language of that chat, and so is the next one', async () => {
        tables({ id: ACCOUNT, preferred_locale: 'ru' });
        await handleBookingReplyUpdate(press(bookingButtonData('c', ID, null, 'ky')));
        const { text, replyMarkup } = jest.mocked(sendTelegramBotMessage).mock.calls[0][0] as { text: string; replyMarkup: { inline_keyboard: Array<Array<{ callback_data: string }>> } };
        expect(text).not.toContain('Отменить');
        expect(replyMarkup.inline_keyboard.flat().every((item) => item.callback_data.endsWith(':ky'))).toBe(true);
    });

    test('a guest cancels what they booked in this chat', async () => {
        tables(null);
        guestBookings = [ID];
        await handleBookingReplyUpdate(press(bookingButtonData('y', ID)));
        expect(editTelegramBotMessageText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('cancelled') }));
    });

    test('a Telegram without an account changes nothing; a group is ignored; a failure offers the same button', async () => {
        tables(null);
        await handleBookingReplyUpdate(press(bookingButtonData('y', ID)));
        expect(editTelegramBotMessageText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('could not find') }));
        jest.clearAllMocks();
        expect(await handleBookingReplyUpdate(press(bookingButtonData('y', ID), { message: { message_id: 7, chat: { id: -5, type: 'group' } } }))).toBe(true);
        expect(editTelegramBotMessageText).not.toHaveBeenCalled();
        jest.mocked(getServiceClient).mockImplementation(() => { throw new Error('down'); });
        const data = bookingButtonData('y', ID);
        expect(await handleBookingReplyUpdate(press(data))).toBe(true);
        expect(editTelegramBotMessageText).toHaveBeenCalledWith(expect.objectContaining({ replyMarkup: { inline_keyboard: [[{ text: 'Yes, cancel', callback_data: data }]] } }));
    });
});
