import { EMAIL_SENDER, getEmailFrom } from '@/lib/env';
import { sendEmail } from '@/lib/senders/email';

const mockSend = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send: (...args: unknown[]) => mockSend(...args) } })) }));

describe('the sender of letters', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        mockSend.mockReset().mockResolvedValue({});
        process.env = { ...originalEnv, RESEND_API_KEY: 'synthetic-key' };
    });
    afterAll(() => { process.env = originalEnv; });

    it('is on a domain the project controls', () => {
        expect(EMAIL_SENDER).toBe('Kelchi <noreply@mail.kelchi.kg>');
    });

    // kezek.kg belongs to someone else since November 2026: a letter from it is refused by Resend.
    it.each(['Kezek <noreply@mail.kezek.kg>', 'noreply@mail.kezek.kg', 'NoReply@Kezek.kg', ' Kezek <a@b.mail.kezek.kg> '])(
        'replaces a sender left from the lost domain (%j)', async (configured) => {
            process.env.EMAIL_FROM = configured;

            expect(getEmailFrom()).toBe(EMAIL_SENDER);
            await sendEmail({ to: 'client@example.test', subject: 's', html: 'h', text: 't' });
            expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ from: EMAIL_SENDER }));
        });

    it.each(['Kelchi <noreply@mail.kelchi.kg>', 'Shop <hello@notkezek.kg>', 'hello@kezek.kg.example.test'])(
        'keeps any other sender (%j)', (configured) => {
            process.env.EMAIL_FROM = configured;

            expect(getEmailFrom()).toBe(configured);
        });

    // The daily limit of the mail service is answered, not thrown: a letter that never left was taken for sent and not tried again (B-124).
    it('a refused letter is an error, and nobody is named in it', async () => {
        process.env.EMAIL_FROM = EMAIL_SENDER;
        mockSend.mockResolvedValue({ data: null, error: { name: 'daily_quota_exceeded', message: 'You have reached your daily quota: client@example.test' } });
        await expect(sendEmail({ to: 'client@example.test', subject: 's', html: 'h', text: 't' })).rejects.toThrow(/^EMAIL_REFUSED: daily_quota_exceeded$/);
    });

    it.each([undefined, '', '  '])('sends nothing while no sender is set (%j)', async (configured) => {
        if (configured === undefined) delete process.env.EMAIL_FROM;
        else process.env.EMAIL_FROM = configured;

        expect(getEmailFrom()).toBe('');
        await expect(sendEmail({ to: 'client@example.test', subject: 's', html: 'h', text: 't' }))
            .rejects.toThrow('EMAIL_FROM is not configured');
        expect(mockSend).not.toHaveBeenCalled();
    });
});
