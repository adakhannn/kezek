jest.mock('@/lib/businessRoleApplicationNotificationService', () => ({ notifyStaffInvitationCreated: jest.fn() }));
jest.mock('@/lib/staffSchedule', () => ({ initializeStaffSchedule: jest.fn() }));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn(), logWarn: jest.fn() }));

import { createTableMock, expectBusinessScoped, type RecordedQuery } from '../api/testHelpers';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { notifyStaffInvitationCreated } from '@/lib/businessRoleApplicationNotificationService';
import { runStaffCreateFromUser } from '@/lib/staffCreateFromUserService';

const has = (query: RecordedQuery, method: string) => query.calls.some(([name]) => name === method);
const eq = (query: RecordedQuery, column: string) => query.calls.some(([name, col]) => name === 'eq' && col === column);

/**
 * A card added by name (no account) is linked later through the usual invitation: create-from-user
 * with staff_id invites the account to that card; accepting it links the card (accept_staff_invitation).
 */
describe('create-from-user with staff_id: invite an account to an existing card without one', () => {
    const bizId = 'biz-1';
    const cardId = 'card-by-name';
    const userId = 'account-1';

    function client({
        card = { id: cardId, branch_id: 'branch-1', user_id: null } as unknown,
        ownCard = null as unknown,
        personPending = null as unknown,
        cardPending = null as unknown,
    } = {}) {
        const admin = createTableMock({
            staff: (query) => (eq(query, 'id') ? { data: card } : { data: ownCard }),
            staff_invitations: (query) => {
                if (has(query, 'insert')) return { data: { id: 'inv-1', staff_id: cardId } };
                return eq(query, 'invited_user_id') ? { data: personPending } : { data: cardPending };
            },
            businesses: { data: { name: 'Biz' } },
            branches: { data: { name: 'Main' } },
        });
        admin.auth.admin.getUserById.mockResolvedValue({ data: { user: { id: userId, user_metadata: {} } }, error: null });
        return admin;
    }

    const run = (admin: ReturnType<typeof client>) =>
        runStaffCreateFromUser({ admin: admin as never, bizId, invitedBy: 'owner-1', body: { user_id: userId, staff_id: cardId } as never });

    beforeEach(() => jest.clearAllMocks());

    test('a pending invitation for that card; no new card, no link, no role', async () => {
        const admin = client();

        const result = await run(admin);

        expect(result).toMatchObject({ ok: true, data: { staff_id: cardId, invitation_id: 'inv-1', status: 'pending' } });
        const insert = admin.queries.find((q) => q.table === 'staff_invitations' && has(q, 'insert'));
        expect(insert?.calls.find(([name]) => name === 'insert')?.[1]).toEqual({ biz_id: bizId, staff_id: cardId, invited_user_id: userId, invited_by: 'owner-1' });
        expect(admin.queries.some((q) => q.table === 'staff' && (has(q, 'insert') || has(q, 'update')))).toBe(false);
        expect(admin.queries.map((q) => q.table)).not.toContain('user_roles');
        expect(notifyStaffInvitationCreated).toHaveBeenCalled();
        expectBusinessScoped(admin, 'staff', bizId);
    });

    test('a card of another business, or one already linked, is not found', async () => {
        for (const card of [null, { id: cardId, branch_id: 'branch-1', user_id: 'someone' }]) {
            expect(await run(client({ card }))).toEqual({
                ok: false, status: 404, error: 'not_found', message: serverStaffRu['server.staff.linkCardNotFound'],
            });
        }
    });

    test('the card already waits for someone else: refused until that invitation is cancelled', async () => {
        const admin = client({ cardPending: { id: 'inv-other' } });
        expect(await run(admin)).toMatchObject({ ok: false, status: 409, message: serverStaffRu['server.staff.linkCardHasInvitation'] });
        expect(admin.queries.some((q) => q.table === 'staff_invitations' && has(q, 'insert'))).toBe(false);
    });

    test('the person is invited to another card: refused; to this card: the same invitation again', async () => {
        expect(await run(client({ personPending: { id: 'inv-x', staff_id: 'other-card' } })))
            .toMatchObject({ ok: false, status: 409, message: serverStaffRu['server.staff.linkPersonInvitedElsewhere'] });
        expect(await run(client({ personPending: { id: 'inv-same', staff_id: cardId } })))
            .toMatchObject({ ok: true, data: { invitation_id: 'inv-same', status: 'pending' } });
    });

    test('a person who already has a card in the business is reported as in the team', async () => {
        expect(await run(client({ ownCard: { id: 'their-card' } }))).toMatchObject({ ok: true, data: { staff_id: 'their-card', status: 'already_staff' } });
    });
});
