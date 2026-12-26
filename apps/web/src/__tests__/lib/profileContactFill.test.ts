import { createTableMock } from '../api/testHelpers';

import { fillEmptyProfileContacts } from '@/lib/profileContactFill';

const typed = { fullName: 'Гульмира', phone: '+996555123456' };
type Row = { full_name: string | null; phone: string | null };

async function fill(profile: Row | null, answers: { write?: { error: unknown } } = {}) {
    const admin = createTableMock({
        profiles: (query) => (query.calls.some(([name]) => name === 'select') ? { data: profile } : { error: answers.write?.error ?? null }),
    });
    await fillEmptyProfileContacts(admin as never, 'user-1', typed);
    return admin.queries.flatMap((query) => query.calls).filter(([name]) => name === 'insert' || name === 'update');
}

describe('fillEmptyProfileContacts', () => {
    it('makes the profile of an account that has none', async () => {
        expect(await fill(null)).toEqual([['insert', { id: 'user-1', full_name: 'Гульмира', phone: '+996555123456' }]]);
    });

    it('fills only what the profile lacks', async () => {
        expect(await fill({ full_name: ' ', phone: null })).toEqual([['update', { full_name: 'Гульмира', phone: '+996555123456' }]]);
        expect(await fill({ full_name: 'Анара', phone: null })).toEqual([['update', { phone: '+996555123456' }]]);
        expect(await fill({ full_name: 'owner@example.com', phone: '+996700000001' })).toEqual([['update', { full_name: 'Гульмира' }]]);
    });

    it('never changes a name and a phone that are there', async () => {
        expect(await fill({ full_name: 'Анара', phone: '+996700000001' })).toEqual([]);
    });

    it('does not fail the form when the profile cannot be written', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        await expect(fill({ full_name: null, phone: null }, { write: { error: { code: '42501', message: 'no' } } })).resolves.toHaveLength(1);
        warn.mockRestore();
    });
});
