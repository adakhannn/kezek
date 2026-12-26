jest.mock('@/lib/businessRoleApplicationNotificationService', () => ({
    notifyStaffInvitationCreated: jest.fn(),
}));

jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn(), logWarn: jest.fn() }));

import { createTableMock, expectBusinessScoped, type RecordedQuery } from '../api/testHelpers';

import { notifyStaffInvitationCreated } from '@/lib/businessRoleApplicationNotificationService';
import { logWarn } from '@/lib/log';
import { normalizeStaffPhone, runStaffCreate } from '@/lib/staffCreateService';

const has = (query: RecordedQuery, method: string) => query.calls.some(([name]) => name === method);

describe('staffCreateService (API-06: no linking, silent invitation)', () => {
    const bizId = 'biz-id';
    const managerId = 'user-id';
    const body = { full_name: 'Test Staff', email: 'test@example.com', branch_id: 'branch-id', is_active: true };

    function sessionClient(roles: unknown[]) {
        return createTableMock({
            user_roles: { data: roles },
            staff: (query) => (has(query, 'insert') ? { data: { id: 'staff-id' } } : { data: null }),
        });
    }

    function adminClient({ accounts = [] as unknown[], ownCard = null as unknown, pending = null as unknown, invitationInsert = { data: { id: 'inv-id', staff_id: 'staff-id' } } as unknown } = {}) {
        const admin = createTableMock({
            staff: { data: ownCard },
            staff_invitations: (query) => (has(query, 'insert') ? invitationInsert as { data?: unknown; error?: unknown } : { data: pending }),
            staff_branch_assignments: { data: null },
            businesses: { data: { name: 'Test Biz' } },
            branches: { data: { name: 'Main' } },
        });
        admin.rpc.mockResolvedValue({ data: accounts, error: null });
        return admin;
    }

    const run = (supabase: ReturnType<typeof sessionClient>, admin: ReturnType<typeof adminClient>, input = body) =>
        runStaffCreate({ supabase: supabase as never, admin: admin as never, userId: managerId, bizId, body: input });

    const expected = {
        ok: true,
        data: { id: 'staff-id', services_linked: 0, schedule_initialized: false, schedule_days_created: 0, schedule_error: null },
    };

    beforeEach(() => {
        jest.clearAllMocks();
        (notifyStaffInvitationCreated as jest.Mock).mockResolvedValue(undefined);
    });

    test('returns forbidden when caller has no manager role in business', async () => {
        const result = await run(sessionClient([]), adminClient());

        expect(result).toEqual({ ok: false, status: 403, error: 'forbidden', message: 'Доступ запрещен' });
    });

    test('never links the card; the confirmed account gets a pending invitation and no role', async () => {
        const supabase = sessionClient([{ roles: { key: 'owner' } }]);
        const admin = adminClient({ accounts: [{ id: 'account-id' }] });

        const result = await run(supabase, admin);

        expect(result).toEqual(expected);
        const insert = supabase.queries.find((query) => query.table === 'staff' && has(query, 'insert'));
        expect(insert?.calls.find(([name]) => name === 'insert')?.[1]).toMatchObject({ user_id: null, biz_id: bizId });
        expect(admin.rpc).toHaveBeenCalledWith('find_accounts_by_contact', expect.objectContaining({ p_email: 'test@example.com' }));
        const invitation = admin.queries.find((query) => query.table === 'staff_invitations' && has(query, 'insert'));
        expect(invitation?.calls.find(([name]) => name === 'insert')?.[1]).toEqual({
            biz_id: bizId, staff_id: 'staff-id', invited_user_id: 'account-id', invited_by: managerId,
        });
        expect(admin.queries.map((query) => query.table)).not.toContain('user_roles');
        expectBusinessScoped(admin, 'staff', bizId);
        expectBusinessScoped(admin, 'staff_invitations', bizId);
    });

    test('the services and the hours chosen in the form are saved with the card', async () => {
        const [cut, colour] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
        const admin = createTableMock({
            staff_branch_assignments: { data: null },
            services: { data: [{ id: cut }, { id: colour }] },
            service_staff: { data: null },
            branch_working_hours: { data: [{ day_of_week: 1, intervals: [{ start: '09:00', end: '20:00' }], breaks: [] }] },
            businesses: { data: { tz: 'Asia/Bishkek' } },
        });
        admin.rpc.mockResolvedValue({ data: { ok: true }, error: null });
        const { email: _email, ...withoutEmail } = body;

        const result = await runStaffCreate({
            supabase: sessionClient([{ roles: { key: 'owner' } }]) as never, admin: admin as never, userId: managerId, bizId,
            body: { ...withoutEmail, service_ids: [cut], schedule: 'branch' },
        });

        expect(result).toEqual({ ok: true, data: { id: 'staff-id', services_linked: 1, schedule_initialized: true, schedule_days_created: 1, schedule_error: null } });
        expect(admin.queries.find((query) => query.table === 'service_staff')?.calls[0][1]).toEqual([{ service_id: cut, staff_id: 'staff-id', is_active: true }]);
        expect(admin.rpc).toHaveBeenCalledWith('publish_staff_schedule', expect.objectContaining({ p_staff: 'staff-id', p_actor: managerId, p_branch: 'branch-id' }));
    });

    test('services or a schedule of another kind are refused before the card is saved', async () => {
        for (const wrong of [{ service_ids: ['not-an-id'] }, { schedule: 'always' }]) {
            const supabase = sessionClient([{ roles: { key: 'owner' } }]);
            const result = await run(supabase, adminClient(), { ...body, ...wrong } as never);
            expect(result).toMatchObject({ ok: false, status: 400, error: 'validation' });
            expect(supabase.queries.some((query) => has(query, 'insert'))).toBe(false);
        }
    });

    // The response must not reveal whether an account with this contact exists.
    test('the response is the same with and without a matching account', async () => {
        const withAccount = await run(sessionClient([{ roles: { key: 'owner' } }]), adminClient({ accounts: [{ id: 'account-id' }] }));
        const withoutAccount = await run(sessionClient([{ roles: { key: 'owner' } }]), adminClient({ accounts: [] }));

        expect(withAccount).toEqual(expected);
        expect(withoutAccount).toEqual(expected);
        expect(withAccount.ok && 'user_linked' in withAccount.data).toBe(false);
    });

    test('no invitation when the account already has a card or a pending invitation in the business', async () => {
        const withCard = adminClient({ accounts: [{ id: 'account-id' }], ownCard: { id: 'own-card' } });
        await run(sessionClient([{ roles: { key: 'owner' } }]), withCard);
        const withPending = adminClient({ accounts: [{ id: 'account-id' }], pending: { id: 'inv-old', staff_id: 'other-card' } });
        await run(sessionClient([{ roles: { key: 'owner' } }]), withPending);

        for (const admin of [withCard, withPending]) {
            expect(admin.queries.some((query) => query.table === 'staff_invitations' && has(query, 'insert'))).toBe(false);
        }
    });

    test('a failed account lookup still creates the card, without an invitation', async () => {
        const admin = adminClient();
        admin.rpc.mockResolvedValue({ data: null, error: { message: 'timeout' } });

        const result = await run(sessionClient([{ roles: { key: 'owner' } }]), admin);

        expect(result).toEqual(expected);
        expect(admin.queries.map((query) => query.table)).not.toContain('staff_invitations');
    });

    test('a new invitation is announced to the matched account', async () => {
        const admin = adminClient({ accounts: [{ id: 'account-id' }] });
        await run(sessionClient([{ roles: { key: 'owner' } }]), admin);

        expect(notifyStaffInvitationCreated).toHaveBeenCalledWith(admin, { invitedUserId: 'account-id', businessName: 'Test Biz', branchName: 'Main' });
        expectBusinessScoped(admin, 'branches', bizId);
    });

    test('no announcement without a new invitation: own card, pending one, or a concurrent one', async () => {
        const owner = () => sessionClient([{ roles: { key: 'owner' } }]);
        await run(owner(), adminClient({ accounts: [{ id: 'account-id' }], ownCard: { id: 'own-card' } }));
        await run(owner(), adminClient({ accounts: [{ id: 'account-id' }], pending: { id: 'inv-old', staff_id: 'other-card' } }));
        await run(owner(), adminClient({ accounts: [] }));
        // 23505: another card got the invitation first; createPendingStaffInvitation returns that one.
        let lookups = 0;
        const concurrent = createTableMock({
            staff: { data: null },
            staff_invitations: (query) => {
                if (has(query, 'insert')) return { error: { code: '23505', message: 'duplicate' } };
                lookups += 1;
                return lookups === 1 ? { data: null } : { data: { id: 'inv-first', staff_id: 'other-card' } };
            },
        });
        concurrent.rpc.mockResolvedValue({ data: [{ id: 'account-id' }], error: null });
        await run(owner(), concurrent as never);

        expect(notifyStaffInvitationCreated).not.toHaveBeenCalled();
    });

    test('a failed announcement does not fail the card or the invitation', async () => {
        (notifyStaffInvitationCreated as jest.Mock).mockRejectedValue(new Error('smtp down'));
        const admin = adminClient({ accounts: [{ id: 'account-id' }] });

        const result = await run(sessionClient([{ roles: { key: 'owner' } }]), admin);

        expect(result).toEqual(expected);
        expect(admin.queries.some((query) => query.table === 'staff_invitations' && has(query, 'insert'))).toBe(true);
        expect(logWarn).toHaveBeenCalledWith('StaffInvitationNotification', 'Staff invitation notification failed', expect.any(Error));
    });

    test('no contact, no lookup', async () => {
        const admin = adminClient();
        await run(sessionClient([{ roles: { key: 'owner' } }]), admin, { full_name: 'Test Staff', branch_id: 'branch-id', is_active: true } as typeof body);

        expect(admin.rpc).not.toHaveBeenCalled();
    });

    // «Добавить мастера по имени» (salon onboarding): a card without a Kelchi account.
    describe('a master without an account', () => {
        const byName = { full_name: '  Айгуль  ', phone: '+996 555 12-34-56', branch_id: 'branch-id', is_active: true };

        test('name and phone only: an unlinked card with the trimmed name and the phone as E.164', async () => {
            const supabase = sessionClient([{ roles: { key: 'owner' } }]);
            const admin = adminClient({ accounts: [] });

            const result = await run(supabase, admin, byName as typeof body);

            expect(result.ok).toBe(true);
            const insert = supabase.queries.find((query) => query.table === 'staff' && has(query, 'insert'));
            expect(insert?.calls.find(([name]) => name === 'insert')?.[1]).toMatchObject({
                full_name: 'Айгуль', phone: '+996555123456', email: null, user_id: null, biz_id: bizId, branch_id: 'branch-id',
            });
            // The usual invitation path is tried with the normalized phone; nobody confirmed it here.
            expect(admin.rpc).toHaveBeenCalledWith('find_accounts_by_contact', expect.objectContaining({ p_phone_digits: '996555123456' }));
            expect(admin.queries.some((query) => query.table === 'staff_invitations' && has(query, 'insert'))).toBe(false);
            expect(admin.queries.map((query) => query.table)).not.toContain('user_roles');
        });

        test('a blank name or a phone that is not a phone is refused before any write', async () => {
            const supabase = sessionClient([{ roles: { key: 'owner' } }]);
            const blank = await run(supabase, adminClient(), { ...byName, full_name: '   ' } as typeof body);
            const badPhone = await run(supabase, adminClient(), { ...byName, phone: 'call me' } as typeof body);
            const longName = await run(supabase, adminClient(), { ...byName, full_name: 'А'.repeat(101) } as typeof body);

            expect(blank).toMatchObject({ ok: false, status: 400, message: 'Имя и филиал обязательны' });
            expect(badPhone).toMatchObject({ ok: false, status: 400, error: 'validation' });
            expect(longName).toMatchObject({ ok: false, status: 400, error: 'validation' });
            expect(supabase.queries.some((query) => query.table === 'staff' && has(query, 'insert'))).toBe(false);
        });

        test('normalizeStaffPhone', () => {
            expect(normalizeStaffPhone(undefined)).toBeNull();
            expect(normalizeStaffPhone('  ')).toBeNull();
            expect(normalizeStaffPhone('+996 (555) 12-34-56')).toBe('+996555123456');
            expect(normalizeStaffPhone('996555123456')).toBe('+996555123456');
            // A local Kyrgyz number, as the account lookup reads it.
            expect(normalizeStaffPhone('0555 123 456')).toBe('+996555123456');
            expect(normalizeStaffPhone('abc')).toBe(false);
            expect(normalizeStaffPhone('+0555')).toBe(false);
        });
    });
});
