import { notifyBusinessApplicationRejected, notifyStaffApplicationSubmitted, notifyStaffInvitationCreated } from '@/lib/businessRoleApplicationNotificationService';
import { sendTelegram } from '@/lib/senders/telegram';
import { sendWhatsApp } from '@/lib/senders/whatsapp';
import { sendEmail } from '@/lib/senders/email';

jest.mock('@/lib/senders/telegram', () => ({ sendTelegram: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/senders/whatsapp', () => ({ sendWhatsApp: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/senders/email', () => ({ sendEmail: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));

describe('staff application delivery', () => {
    const original = process.env;
    beforeEach(() => {
        jest.clearAllMocks();
        process.env = { ...original, NODE_ENV: 'development', NEXT_PUBLIC_SITE_ORIGIN: 'https://kezek.kg', LOCAL_AUTH_PUBLIC_ORIGIN: 'https://test.trycloudflare.com', WHATSAPP_STAFF_APPLICATION_OWNER_TEMPLATE_NAME: 'kezek_staff_application_owner', WHATSAPP_APPLICATION_NAMED_PARAMETERS: '{"staff_owner":["business_name","applicant_name"]}' };
    });
    afterEach(() => { process.env = original; });
    const admin = {
        from(table: string) {
            let id = '';
            return {
                select() { return this; },
                eq(key: string, value: string) { if (key === 'id') id = value; return this; },
                async maybeSingle() {
                    return { data: table === 'businesses' ? { name: 'Test business', owner_id: 'owner' } : { notify_email: false, notify_telegram: true, telegram_verified: true, telegram_id: id === 'owner' ? 1 : 2, notify_whatsapp: id === 'owner', whatsapp_verified: true, whatsapp_phone: '+996555000000' } };
                },
                then(resolve: (value: unknown) => unknown) { return Promise.resolve(resolve({ data: [] })); },
            };
        },
        rpc: jest.fn().mockResolvedValue({ data: [], error: null }),
        auth: { admin: { getUserById: jest.fn().mockResolvedValue({ data: { user: {} }, error: null }) } },
    };
    const application = { id: 'application', businessId: 'biz', origin: 'https://localhost:3000', applicant: { id: 'staff', name: 'Person' } };
    test('both Telegram recipients get public URLs and owner WhatsApp gets named values', async () => {
        await notifyStaffApplicationSubmitted(admin, application);
        expect(sendTelegram).toHaveBeenCalledTimes(2);
        for (const [message] of (sendTelegram as jest.Mock).mock.calls) {
            expect(message.text).toContain('https://test.trycloudflare.com/');
            expect(message.text).not.toContain('localhost');
        }
        expect(sendWhatsApp).toHaveBeenCalledTimes(1);
        expect(sendWhatsApp).toHaveBeenCalledWith(expect.objectContaining({ template: expect.objectContaining({ name: 'kezek_staff_application_owner', components: [{ type: 'body', parameters: [{ type: 'text', text: 'Test business', parameter_name: 'business_name' }, { type: 'text', text: 'Person', parameter_name: 'applicant_name' }] }] }) }));
        expect(sendEmail).not.toHaveBeenCalled();
    });
    test('Telegram gets the plain text escaped for parse_mode HTML (API-07)', async () => {
        await notifyStaffApplicationSubmitted(admin, { ...application, applicant: { id: 'staff', name: '<b>Eve & Co</b>' } });
        expect(sendTelegram).toHaveBeenCalledTimes(2);
        for (const [message] of (sendTelegram as jest.Mock).mock.calls) expect(message.text).not.toContain('<b>');
        const owner = (sendTelegram as jest.Mock).mock.calls.map(([message]) => message.text).find((text: string) => text.includes('Eve'));
        expect(owner).toContain('&lt;b&gt;Eve &amp; Co&lt;/b&gt;');
    });

    test('bad WhatsApp config cannot stop independent Telegram delivery', async () => {
        process.env.WHATSAPP_APPLICATION_NAMED_PARAMETERS = '{';
        await expect(notifyStaffApplicationSubmitted(admin, application)).resolves.toBeUndefined();
        expect(sendTelegram).toHaveBeenCalledTimes(2);
        expect(sendWhatsApp).not.toHaveBeenCalled();
    });
});

describe('staff invitation delivery (API-06)', () => {
    const original = process.env;
    beforeEach(() => {
        jest.clearAllMocks();
        process.env = { ...original, NODE_ENV: 'development', NEXT_PUBLIC_SITE_ORIGIN: 'https://kezek.kg', LOCAL_AUTH_PUBLIC_ORIGIN: 'https://test.trycloudflare.com' };
    });
    afterEach(() => { process.env = original; });
    const admin = {
        from(table: string) {
            return {
                select() { return this; },
                eq() { return this; },
                async maybeSingle() {
                    return { data: { notify_email: true, notify_telegram: true, telegram_verified: true, telegram_id: 7, notify_whatsapp: true, whatsapp_verified: true, whatsapp_phone: '+996555000000' } };
                },
                then(resolve: (value: unknown) => unknown) {
                    return Promise.resolve(resolve({ data: table === 'user_notification_emails' ? [{ email: 'Invitee@Example.com' }] : [] }));
                },
            };
        },
        rpc: jest.fn().mockResolvedValue({ data: [], error: null }),
        auth: { admin: { getUserById: jest.fn().mockResolvedValue({ data: { user: {} }, error: null }) } },
    };

    test('e-mail and Telegram get the invitation with the cabinet link; no WhatsApp template exists', async () => {
        await notifyStaffInvitationCreated(admin, { invitedUserId: 'invitee', businessName: 'Salon <One>', branchName: 'Center' });

        expect(sendEmail).toHaveBeenCalledTimes(1);
        const [email] = (sendEmail as jest.Mock).mock.calls[0];
        expect(email.to).toBe('invitee@example.com');
        expect(email.text).toBe('«Salon <One>» (филиал «Center») приглашает вас в команду. Откройте личный кабинет Kelchi, чтобы принять или отклонить приглашение: https://test.trycloudflare.com/cabinet');
        expect(email.html).toContain('Salon &lt;One&gt;');
        expect(email.html).toContain('href="https://test.trycloudflare.com/cabinet"');
        expect(sendTelegram).toHaveBeenCalledWith({ chatId: 7, text: expect.stringContaining('Salon &lt;One&gt;') });
        expect(sendWhatsApp).not.toHaveBeenCalled();
    });

    test('without a branch the text names the business only', async () => {
        await notifyStaffInvitationCreated(admin, { invitedUserId: 'invitee', businessName: 'Salon' });

        const [email] = (sendEmail as jest.Mock).mock.calls[0];
        expect(email.text.startsWith('«Salon» приглашает вас в команду.')).toBe(true);
        expect(email.text).not.toContain('филиал');
    });
});

describe('business application rejection delivery', () => {
    const original = process.env;
    beforeEach(() => {
        jest.clearAllMocks();
        process.env = { ...original, NODE_ENV: 'development', NEXT_PUBLIC_SITE_ORIGIN: 'https://kezek.kg', LOCAL_AUTH_PUBLIC_ORIGIN: 'https://test.trycloudflare.com', WHATSAPP_BUSINESS_APPLICATION_APPROVED_TEMPLATE_NAME: 'kezek_business_approved' };
    });
    afterEach(() => { process.env = original; });

    const confirmedAccount = { email: 'Ada@Example.com', email_confirmed_at: '2026-11-01T00:00:00Z' };
    function adminWith(application: Record<string, unknown> | null, locale: string | null = null, authUser: Record<string, unknown> = confirmedAccount) {
        return {
            from(table: string) {
                return {
                    select() { return this; },
                    eq() { return this; },
                    async maybeSingle() {
                        if (table === 'business_registration_applications') return { data: application, error: null };
                        return { data: { notify_email: true, notify_telegram: true, telegram_verified: true, telegram_id: 9, notify_whatsapp: true, whatsapp_verified: true, whatsapp_phone: '+996555000000', preferred_locale: locale } };
                    },
                    then(resolve: (value: unknown) => unknown) { return Promise.resolve(resolve({ data: [] })); },
                };
            },
            rpc: jest.fn().mockResolvedValue({ data: [], error: null }),
            auth: { admin: { getUserById: jest.fn().mockResolvedValue({ data: { user: authUser }, error: null }) } },
        };
    }
    // email is the address typed into the application form: never a recipient (security package 3A).
    const rejected = { applicant_user_id: 'applicant', contact_name: 'Ada', email: 'stranger@example.invalid', business_name: 'Salon <Osh>', review_note: 'Нет ссылки на салон', status: 'rejected' };

    test('e-mail and Telegram carry the reason and the link to apply again; WhatsApp is skipped', async () => {
        await notifyBusinessApplicationRejected(adminWith(rejected), { applicationId: 'app-1' });

        expect(sendEmail).toHaveBeenCalledTimes(1);
        const [email] = (sendEmail as jest.Mock).mock.calls[0];
        expect(email.to).toBe('ada@example.com');
        expect(email.subject).toBe('Kelchi: заявка на подключение «Salon <Osh>» отклонена');
        expect(email.text).toContain('Причина: Нет ссылки на салон');
        expect(email.text).toContain('https://test.trycloudflare.com/business/apply');
        expect(email.html).toContain('Salon &lt;Osh&gt;');
        expect(email.html).toContain('<p>Причина: Нет ссылки на салон</p>');
        expect(sendTelegram).toHaveBeenCalledWith({ chatId: 9, text: expect.stringContaining('Причина: Нет ссылки на салон') });
        expect(sendWhatsApp).not.toHaveBeenCalled();
    });

    test('without a reason the message has no reason line', async () => {
        await notifyBusinessApplicationRejected(adminWith({ ...rejected, review_note: null }), { applicationId: 'app-1' });
        const [email] = (sendEmail as jest.Mock).mock.calls[0];
        expect(email.text).not.toContain('Причина');
        expect(email.html).not.toContain('Причина');
    });

    test('the applicant gets it in their language', async () => {
        await notifyBusinessApplicationRejected(adminWith(rejected, 'en'), { applicationId: 'app-1' });
        const [email] = (sendEmail as jest.Mock).mock.calls[0];
        expect(email.subject).toBe('Kelchi: the application to add “Salon <Osh>” was declined');
        expect(email.text).toContain('Reason: Нет ссылки на салон');
    });

    test('the address typed into the form is never mailed; an unconfirmed account e-mail neither', async () => {
        await notifyBusinessApplicationRejected(adminWith(rejected, null, { email: 'ada@example.com', email_confirmed_at: null }), { applicationId: 'app-1' });
        expect(sendEmail).not.toHaveBeenCalled();
        expect(sendTelegram).toHaveBeenCalledWith({ chatId: 9, text: expect.stringContaining('Salon') });
    });

    test('nothing is sent for an application that is not rejected', async () => {
        await notifyBusinessApplicationRejected(adminWith({ ...rejected, status: 'new' }), { applicationId: 'app-1' });
        expect(sendEmail).not.toHaveBeenCalled();
        expect(sendTelegram).not.toHaveBeenCalled();
    });
});
