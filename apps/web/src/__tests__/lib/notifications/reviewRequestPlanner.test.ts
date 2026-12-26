import { getEmailFrom, getWhatsAppBookingTemplateLanguage, getWhatsAppReviewRequestTemplateName } from '@/lib/env';
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import { planReviewRequest, reviewRequestTexts } from '@/lib/notifications/reviewRequestPlanner';
import type { BookingRow, ParticipantData } from '@/lib/notifications/types';
import { listPushTokens } from '@/lib/pushTokens';
import { hashReviewToken, REVIEW_TOKEN_PATTERN } from '@/lib/reviewRequests/reviewToken';

jest.mock('@/lib/notifications/ParticipantDataService');
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/env', () => ({
    getEmailFrom: jest.fn(() => 'Kelchi <synthetic@example.invalid>'), getSiteOrigin: () => 'https://example.invalid',
    getWhatsAppReviewRequestTemplateName: jest.fn(() => ''), getWhatsAppBookingTemplateLanguage: jest.fn(),
    getWhatsAppBookingTemplateName: jest.fn(() => ''),
}));

const participant = (values: Partial<ParticipantData> = {}): ParticipantData => ({
    email: null, notificationEmails: [], name: 'Synthetic', phone: null, whatsappPhone: null, telegramId: null,
    notifyEmail: true, notifyWhatsApp: true, notifyTelegram: true, whatsappVerified: false, telegramVerified: false, ...values,
});
const booking: BookingRow = {
    id: 'booking-1', notification_revision: 3, status: 'paid',
    start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T09:00:00Z', created_at: '2033-12-30T10:00:00Z',
    client_id: 'client-1', client_name: 'Synthetic', client_email: 'typed@example.invalid', client_phone: '0555 12-34-56',
    services: { name_ru: 'Стрижка', name_en: 'Haircut', duration_min: 30, price_from: 100, price_to: 100 },
    staff: { full_name: 'Азамат', email: null, phone: null }, branches: { name: 'Центр', address: null },
    biz: { id: 'biz-1', name: 'Barber <Osh>', tz: 'Asia/Bishkek', slug: 'barber', address: null, phones: null, email_notify_to: ['owner@example.invalid'] },
};
// A guest who booked through the public form (bookings.source 'guest'); a desk booking has source 'web'.
const guest: BookingRow = { ...booking, client_id: null, source: 'guest' };

function mockClient(client: ParticipantData) {
    jest.mocked(ParticipantDataService).mockImplementation(() => ({
        getClientData: jest.fn().mockResolvedValue(client),
    }) as unknown as ParticipantDataService);
}

function issuer() {
    const issued: Array<{ bookingId: string; hash: string }> = [];
    return { issued, issue: jest.fn(async (bookingId: string, hash: string) => { issued.push({ bookingId, hash }); }) };
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(listPushTokens).mockResolvedValue([]);
    jest.mocked(getWhatsAppReviewRequestTemplateName).mockReturnValue('');
    jest.mocked(getWhatsAppBookingTemplateLanguage).mockImplementation(locale => (locale === 'default' ? 'ru' : ''));
    jest.mocked(getEmailFrom).mockReturnValue('Kelchi <synthetic@example.invalid>');
});

test('the texts follow the owner decision and the client language', () => {
    expect(reviewRequestTexts(booking, 'ru').body).toBe('Как вам Стрижка у мастера Азамат? Оцените визит в Barber <Osh>');
    expect(reviewRequestTexts(booking, 'en').body).toBe('How was your Haircut with Азамат? Rate your visit to Barber <Osh>');
    expect(reviewRequestTexts({ ...booking, staff: null }, 'ru').body).toBe('Как вам Стрижка? Оцените визит в Barber <Osh>');
});

test('push first: every install of the client, data {type, bookingId, token}, the stored hash is the token hash', async () => {
    mockClient(participant({ telegramId: 1, telegramVerified: true, notificationEmails: ['client@example.invalid'] }));
    jest.mocked(listPushTokens).mockResolvedValue([
        { user_id: 'client-1', token: 'ExponentPushToken[aaaaaaaaaaaa]' }, { user_id: 'client-1', token: 'ExponentPushToken[bbbbbbbbbbbb]' },
    ]);
    const { issued, issue } = issuer();
    const plan = await planReviewRequest({} as never, booking, 'review_request', issue);
    expect(plan.map(value => value.channel)).toEqual(['push', 'push']);
    expect(issue).toHaveBeenCalledTimes(1);
    const data = plan[0].payload.data as { type: string; bookingId: string; token: string };
    expect(data).toEqual({ type: 'review_request', bookingId: 'booking-1', token: expect.stringMatching(REVIEW_TOKEN_PATTERN) });
    expect(issued[0]).toEqual({ bookingId: 'booking-1', hash: hashReviewToken(data.token) });
    expect(plan[1].payload.data).toEqual(data);
    expect(plan[0].payload).toMatchObject({ title: 'Оцените визит', body: 'Как вам Стрижка у мастера Азамат? Оцените визит в Barber <Osh>' });
    plan.forEach(value => expect(value.key).toMatch(/^push:[a-f0-9]{64}$/));
});

test('else Telegram (linked and verified) with an escaped text and the /r/<token> link', async () => {
    mockClient(participant({ telegramId: 77, telegramVerified: true, notificationEmails: ['client@example.invalid'], locale: 'en' }));
    const { issued, issue } = issuer();
    const plan = await planReviewRequest({} as never, booking, 'review_reminder', issue);
    expect(plan).toHaveLength(1);
    expect(plan[0].channel).toBe('telegram');
    const text = String(plan[0].payload.text);
    expect(text).toContain('Barber &lt;Osh&gt;');
    expect(text).toMatch(/<a href="https:\/\/example\.invalid\/r\/[A-Za-z0-9_-]{43}">Rate the visit<\/a>/);
    const token = /\/r\/([A-Za-z0-9_-]{43})/.exec(text)![1];
    expect(issued[0].hash).toBe(hashReviewToken(token));
});

test('Telegram that is not verified or switched off is skipped; without a WhatsApp template the verified e-mail gets it', async () => {
    mockClient(participant({ telegramId: 77, telegramVerified: false, whatsappPhone: '+996555000111', whatsappVerified: true, notificationEmails: ['a@example.invalid', 'b@example.invalid'] }));
    const { issue } = issuer();
    const plan = await planReviewRequest({} as never, booking, 'review_request', issue);
    expect(plan.map(value => value.channel)).toEqual(['email', 'email']);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(plan[0].payload).toMatchObject({ to: ['a@example.invalid'], subject: 'Kelchi: Оцените визит — Barber <Osh>' });
    expect(String(plan[0].payload.html)).toContain('Barber &lt;Osh&gt;');
    expect(String(plan[0].payload.text)).toMatch(/Оценить визит: https:\/\/example\.invalid\/r\/[A-Za-z0-9_-]{43}/);
    expect(JSON.stringify(plan)).not.toContain('typed@example.invalid');
});

test('WhatsApp only with the template: an account needs its verified number; four parameters, 20% of the quota kept', async () => {
    jest.mocked(getWhatsAppReviewRequestTemplateName).mockReturnValue('kezek_review_request');
    mockClient(participant({ whatsappPhone: '+996555000111', whatsappVerified: true, notificationEmails: ['client@example.invalid'] }));
    const admin = { rpc: jest.fn().mockResolvedValue({ data: true, error: null }) };
    const plan = await planReviewRequest(admin as never, booking, 'review_request', issuer().issue);
    expect(admin.rpc).toHaveBeenCalledWith('review_request_whatsapp_allowed', { p_biz_id: 'biz-1' });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ channel: 'whatsapp', payload: { to: '996555000111', type: 'template', template: { name: 'kezek_review_request', language: { code: 'ru' } } } });
    const parameters = (plan[0].payload.template as { components: Array<{ parameters: Array<{ text: string }> }> }).components[0].parameters.map(value => value.text);
    expect(parameters.slice(0, 3)).toEqual(['Стрижка', 'Азамат', 'Barber <Osh>']);
    expect(parameters[3]).toMatch(/^https:\/\/example\.invalid\/r\/[A-Za-z0-9_-]{43}$/);

    // Less than 20% of the quota left, or the check failed: no WhatsApp, the next channel.
    for (const answer of [{ data: false, error: null }, { data: null, error: { message: 'timeout' } }]) {
        admin.rpc.mockResolvedValue(answer);
        expect((await planReviewRequest(admin as never, booking, 'review_request', issuer().issue)).map(value => value.channel)).toEqual(['email']);
    }
});

test('the reminder never goes over WhatsApp', async () => {
    jest.mocked(getWhatsAppReviewRequestTemplateName).mockReturnValue('kezek_review_request');
    mockClient(participant({ whatsappPhone: '+996555000111', whatsappVerified: true, notificationEmails: ['client@example.invalid'] }));
    const admin = { rpc: jest.fn().mockResolvedValue({ data: true, error: null }) };
    expect((await planReviewRequest(admin as never, booking, 'review_reminder', issuer().issue)).map(value => value.channel)).toEqual(['email']);
    expect(admin.rpc).not.toHaveBeenCalledWith('review_request_whatsapp_allowed', expect.anything());
    mockClient(participant({ notificationEmails: [] }));
    expect(await planReviewRequest(admin as never, guest, 'review_reminder', issuer().issue)).toEqual([]);
});

test('a guest booking: WhatsApp to the booking phone when the template exists, never the typed e-mail', async () => {
    mockClient(participant({ notificationEmails: [] }));
    const { issue } = issuer();
    expect(await planReviewRequest({} as never, guest, 'review_request', issue)).toEqual([]);
    expect(issue).not.toHaveBeenCalled();
    expect(listPushTokens).not.toHaveBeenCalled();

    jest.mocked(getWhatsAppReviewRequestTemplateName).mockReturnValue('kezek_review_request');
    const admin = { rpc: jest.fn().mockResolvedValue({ data: true, error: null }) };
    const plan = await planReviewRequest(admin as never, guest, 'review_request', issue);
    expect(plan).toEqual([expect.objectContaining({ channel: 'whatsapp', payload: expect.objectContaining({ to: '996555123456' }) })]);
});

test('a phone the business typed at the desk never gets WhatsApp', async () => {
    jest.mocked(getWhatsAppReviewRequestTemplateName).mockReturnValue('kezek_review_request');
    mockClient(participant({ notificationEmails: [] }));
    const admin = { rpc: jest.fn().mockResolvedValue({ data: true, error: null }) };
    for (const source of ['web', null, undefined]) {
        expect(await planReviewRequest(admin as never, { ...guest, source }, 'review_request', issuer().issue)).toEqual([]);
    }
    expect(admin.rpc).not.toHaveBeenCalled();
});

test('nobody reachable: no deliveries and no link issued', async () => {
    jest.mocked(getEmailFrom).mockReturnValue('');
    mockClient(participant({ notificationEmails: ['client@example.invalid'], telegramId: 5, notifyTelegram: false, telegramVerified: true }));
    const { issue } = issuer();
    expect(await planReviewRequest({} as never, booking, 'review_request', issue)).toEqual([]);
    expect(issue).not.toHaveBeenCalled();
});

test('a failed token write fails the preparation (the worker retries) instead of sending a dead link', async () => {
    mockClient(participant({ telegramId: 77, telegramVerified: true }));
    const admin = { rpc: jest.fn().mockResolvedValue({ data: null, error: { message: 'timeout' } }) };
    await expect(planReviewRequest(admin as never, booking, 'review_request')).rejects.toThrow('REVIEW_TOKEN_ISSUE_FAILED');
    expect(admin.rpc).toHaveBeenCalledWith('issue_review_request_token', { p_booking_id: 'booking-1', p_token_hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
});
