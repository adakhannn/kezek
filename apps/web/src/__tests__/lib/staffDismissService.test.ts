import { runStaffDeleteService } from '@/lib/staffDeleteService';
import { runStaffDismiss } from '@/lib/staffDismissService';
import { runStaffUpdateById } from '@/lib/staffUpdateByIdService';

/**
 * Who loses which rights when a staff card closes (step 0 of docs/design/ADMIN_AND_RECEPTION.md): a small in-memory
 * database with two businesses, so the test looks at the rows that are left. branch_admins and the trigger that clears it
 * are checked in SQL (scripts/sql/probe-management-rights.sql).
 */
type Row = Record<string, unknown>;

const ROLES = ['owner', 'admin', 'staff', 'client'];
const role = (user_id: string, biz_id: string, key: string): Row => ({ user_id, biz_id, role_id: `role-${key}` });

function database() {
    const tables: Record<string, Row[]> = {
        businesses: [{ id: 'biz', owner_id: 'owner' }, { id: 'other', owner_id: 'other-owner' }],
        branches: [{ id: 'branch', biz_id: 'biz', is_active: true }, { id: 'other-branch', biz_id: 'other', is_active: true }],
        roles: ROLES.map((key) => ({ id: `role-${key}`, key })),
        staff: ['owner', 'admin', 'admin2', 'desk', 'master'].map((id) => ({
            id: `${id}-card`, biz_id: 'biz', branch_id: 'branch', user_id: id, is_active: true, full_name: id,
            percent_master: 60, percent_salon: 40, hourly_rate: null,
        })),
        user_roles: [
            role('owner', 'biz', 'owner'), role('co-owner', 'biz', 'owner'), role('admin', 'biz', 'admin'), role('admin2', 'biz', 'admin'),
            ...['owner', 'admin', 'admin2', 'desk', 'master'].map((id) => role(id, 'biz', 'staff')),
            role('master', 'other', 'staff'), role('admin', 'other', 'admin'), role('owner', 'other', 'staff'),
        ],
        branch_admins: [{ branch_id: 'branch', user_id: 'desk', biz: 'biz' }, { branch_id: 'other-branch', user_id: 'master', biz: 'other' }],
        bookings: [],
    };
    const failing = new Set<string>();
    const from = (table: string) => {
        const filters: Array<(row: Row) => boolean> = [];
        let write: 'delete' | Row | null = null;
        const run = () => {
            if (failing.has(`${table}:${write === 'delete' ? 'delete' : write ? 'update' : 'select'}`)) {
                return { data: null, error: { code: 'XX000', message: 'down', details: null }, count: null };
            }
            const rows = tables[table].filter((row) => filters.every((matches) => matches(row)));
            if (write === 'delete') tables[table] = tables[table].filter((row) => !rows.includes(row));
            else if (write) rows.forEach((row) => Object.assign(row, write));
            return { data: rows, error: null, count: rows.length };
        };
        // branch_admins has no biz_id: the query reaches it through branches.
        const value = (row: Row, column: string) => row[column === 'branches.biz_id' ? 'biz' : column];
        const builder = {
            select: () => builder,
            limit: () => builder,
            eq: (column: string, expected: unknown) => { filters.push((row) => value(row, column) === expected); return builder; },
            neq: (column: string, expected: unknown) => { filters.push((row) => value(row, column) !== expected); return builder; },
            in: (column: string, list: unknown[]) => { filters.push((row) => list.includes(value(row, column))); return builder; },
            gt: () => builder,
            delete: () => { write = 'delete'; return builder; },
            update: (row: Row) => { write = row; return builder; },
            upsert: async (row: Row) => {
                if (!tables[table].some((item) => item.user_id === row.user_id && item.biz_id === row.biz_id && item.role_id === row.role_id)) tables[table].push(row);
                return { error: null };
            },
            maybeSingle: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
            single: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
            then: (resolve: (result: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
        };
        return builder;
    };
    const rpc = jest.fn(async () => ({ data: null, error: null }));
    const keys = (userId: string, bizId = 'biz') => tables.user_roles
        .filter((row) => row.user_id === userId && row.biz_id === bizId).map((row) => String(row.role_id).slice(5)).sort();
    return { admin: { from, rpc } as never, rpc, tables, keys, failing, active: (id: string) => tables.staff.find((row) => row.id === `${id}-card`)?.is_active };
}

const actor = (userId: string, superAdmin: boolean | 'error' = false) => ({
    userId,
    supabase: { rpc: async () => (superAdmin === 'error' ? { data: null, error: { message: 'down' } } : { data: superAdmin, error: null }) } as never,
});
const dismiss = (db: ReturnType<typeof database>, who: ReturnType<typeof actor>, target: string) =>
    runStaffDismiss({ admin: db.admin, bizId: 'biz', actor: who, staffId: `${target}-card` });
const switchOff = (db: ReturnType<typeof database>, who: ReturnType<typeof actor>, target: string) =>
    runStaffUpdateById({ admin: db.admin, bizId: 'biz', userId: who.userId, actor: who, staffId: `${target}-card`, body: { full_name: target, branch_id: 'branch', is_active: false } });
const remove = (db: ReturnType<typeof database>, who: ReturnType<typeof actor>, target: string) =>
    runStaffDeleteService({ admin: db.admin, bizId: 'biz', actor: who, staffId: `${target}-card` });

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { jest.restoreAllMocks(); });

describe('staff dismissal', () => {
    test('an owner dismisses their own master card and stays the owner', async () => {
        const db = database();
        await expect(dismiss(db, actor('owner'), 'owner')).resolves.toEqual({ ok: true });
        expect(db.active('owner')).toBe(false);
        // "Business owners can view own bookings" reads this very row.
        expect(db.keys('owner')).toEqual(['owner']);
        expect(db.tables.businesses[0].owner_id).toBe('owner');
        expect(db.keys('owner', 'other')).toEqual(['staff']);
    });

    test('an owner without the role row keeps owner_id, and their other roles are left alone', async () => {
        const db = database();
        db.tables.user_roles = [role('owner', 'biz', 'staff'), role('owner', 'biz', 'admin')];
        await expect(dismiss(db, actor('owner'), 'owner')).resolves.toEqual({ ok: true });
        expect(db.keys('owner')).toEqual(['admin']);
        expect(db.tables.businesses[0].owner_id).toBe('owner');
    });

    test('a second admin dismisses an ordinary master; another business is untouched', async () => {
        const db = database();
        await expect(dismiss(db, actor('admin2'), 'master')).resolves.toEqual({ ok: true });
        expect(db.active('master')).toBe(false);
        expect(db.keys('master')).toEqual(['client']);
        expect(db.keys('master', 'other')).toEqual(['staff']);
        expect(db.tables.branch_admins).toHaveLength(2);
    });

    test.each([actor('owner'), actor('co-owner'), actor('platform', true)])('$userId dismisses an administrator: the rights go too', async (who) => {
        const db = database();
        await expect(dismiss(db, who, 'admin')).resolves.toEqual({ ok: true });
        expect(db.keys('admin')).toEqual(['client']);
        expect(db.keys('admin', 'other')).toEqual(['admin']);
    });

    test.each([
        ['dismiss', dismiss], ['switch off in the form', switchOff], ['delete', remove],
    ] as const)('%s: an admin cannot remove a person with rights, a second admin included', async (_name, command) => {
        for (const who of ['admin2', 'admin']) {
            // A leftover row of the retired role admin is no right (audit A11): owners and branch administrators stay protected.
            for (const target of ['owner', 'desk']) {
                const db = database();
                await expect(command(db, actor(who), target)).resolves.toMatchObject({ ok: false, status: 403, error: 'forbidden' });
                expect(db.active(target)).toBe(true);
                expect(db.tables.user_roles).toEqual(database().tables.user_roles);
                expect(db.rpc).not.toHaveBeenCalled();
            }
        }
    });

    test('the owner switches off and deletes the card of an administrator; an admin does so with a master', async () => {
        for (const [who, target] of [['owner', 'admin'], ['admin2', 'master']]) {
            const off = database();
            await expect(switchOff(off, actor(who), target)).resolves.toMatchObject({ ok: true });
            expect(off.active(target)).toBe(false);
            const deleted = database();
            await expect(remove(deleted, actor(who), target)).resolves.toEqual({ ok: true });
            expect(deleted.rpc).toHaveBeenCalledWith('delete_staff_without_history', { p_biz_id: 'biz', p_staff_id: `${target}-card` });
        }
    });

    test('unknown rights are not "no rights": 503 and nothing changes', async () => {
        for (const table of ['businesses', 'user_roles', 'branch_admins']) {
            const db = database();
            db.failing.add(`${table}:select`);
            await expect(dismiss(db, actor('admin2'), 'master')).resolves.toMatchObject({ ok: false, status: 503 });
            expect(db.active('master')).toBe(true);
        }
        await expect(dismiss(database(), actor('admin2', 'error'), 'desk')).resolves.toMatchObject({ ok: false, status: 503 });
    });

    test('a failed removal of the administrator role leaves the card active, so the owner can repeat it', async () => {
        const db = database();
        db.failing.add('user_roles:delete');
        await expect(dismiss(db, actor('owner'), 'admin')).resolves.toMatchObject({ ok: false, status: 400 });
        expect(db.active('admin')).toBe(true);
    });

    test('after the role admin is retired (20261231510000) a master is still dismissed; a missing staff role still fails', async () => {
        const db = database();
        db.tables.roles = db.tables.roles.filter((row) => row.key !== 'admin');
        db.tables.user_roles = db.tables.user_roles.filter((row) => row.role_id !== 'role-admin');
        await expect(dismiss(db, actor('owner'), 'master')).resolves.toEqual({ ok: true });
        expect(db.active('master')).toBe(false);
        expect(db.keys('master')).toEqual(['client']);
        const broken = database();
        broken.tables.roles = broken.tables.roles.filter((row) => row.key !== 'staff');
        await expect(dismiss(broken, actor('owner'), 'master')).resolves.toMatchObject({ ok: false, status: 500 });
    });

    test('a card of another business is not found, and future bookings stop the dismissal', async () => {
        const db = database();
        db.tables.staff[4].biz_id = 'other';
        await expect(dismiss(db, actor('owner'), 'master')).resolves.toMatchObject({ ok: false, status: 404, message: 'Сотрудник не найден' });
        const busy = database();
        busy.tables.bookings.push({ id: 'b', biz_id: 'biz', staff_id: 'admin-card', status: 'confirmed' });
        await expect(dismiss(busy, actor('owner'), 'admin')).resolves.toMatchObject({ ok: false, status: 409 });
        expect(busy.keys('admin')).toEqual(['admin', 'staff']);
    });
});
