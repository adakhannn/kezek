import { decideSignInRedirect, type CurrentBusinessState } from '@/lib/signInRedirectLogic';
import type { ViewerAccount } from '@/lib/viewerAccount';

const CLIENT: ViewerAccount = {
    superAdmin: false, owner: false, staffCard: false, staffRole: false, administrator: false, fullName: 'Айгуль', telegram: false, audience: null,
};

/** A person who has just signed in; `account` is null when it could not be read. */
function signedIn(account: Partial<ViewerAccount> | null, state: CurrentBusinessState | null = null) {
    const deps = {
        fetchAccount: jest.fn(async () => account && { ...CLIENT, ...account }),
        fetchCurrentBusinessState: jest.fn(async () => state),
        setCurrentBusiness: jest.fn(async (_bizId: string) => {}),
        warn: jest.fn(),
    };
    return { ...deps, goesTo: (fallback = '/') => decideSignInRedirect(deps, fallback, 'user-1') };
}
const EVERY_ROLE = { superAdmin: true, owner: true, administrator: true, staffCard: true, staffRole: true };

describe('signInRedirectLogic', () => {
    test.each([
        '/b/test-business/booking?step=5&day=2026-10-12&service=1',
        '/auth/callback-mobile?state=1',
        '/custom',
    ])('the page the person came from is kept whatever their roles are, and nothing is asked: %s', async (destination) => {
        const person = signedIn(EVERY_ROLE);
        await expect(person.goesTo(destination)).resolves.toBe(destination);
        expect(person.fetchAccount).not.toHaveBeenCalled();
        expect(person.fetchCurrentBusinessState).not.toHaveBeenCalled();
    });

    test('a foreign address is no destination', async () => {
        await expect(signedIn({ staffCard: true }).goesTo('//evil.example/path')).resolves.toBe('/staff');
        await expect(signedIn({}).goesTo('https://evil.example/after-login')).resolves.toBe('/');
    });

    test.each<[string, string, Partial<ViewerAccount>, number]>([
        ['the platform admin', '/admin', EVERY_ROLE, 1],
        ['an owner before their other cabinets', '/dashboard', { ...EVERY_ROLE, superAdmin: false }, 2],
        ['an administrator who is a master too', '/administrator', { administrator: true, staffCard: true, staffRole: true }, 1],
        ['a master with a card', '/staff', { staffCard: true }, 1],
        ['a master without a card', '/staff', { staffRole: true }, 1],
        ['a client', '/', {}, 1],
    ])('%s goes to %s', async (_who, cabinet, account, questions) => {
        const person = signedIn(account);
        await expect(person.goesTo()).resolves.toBe(cabinet);
        // One question, however many cabinets there are to choose from; only an owner is asked about their businesses.
        expect(person.fetchAccount.mock.calls).toEqual([['user-1']]);
        expect(person.fetchAccount.mock.calls.length + person.fetchCurrentBusinessState.mock.calls.length).toBe(questions);
        expect(person.setCurrentBusiness).not.toHaveBeenCalled();
    });

    test.each<[string, string | null, string[]]>([
        ['nothing has been chosen yet', null, ['biz-1']],
        ['the choice is a business they manage no longer', 'biz-old', ['biz-1']],
        ['it is chosen already', 'biz-1', []],
    ])('the only business is the one that opens: %s', async (_name, currentBizId, chosen) => {
        const person = signedIn({ owner: true }, { currentBizId, businesses: [{ id: 'biz-1' }] });
        await expect(person.goesTo()).resolves.toBe('/dashboard');
        expect(person.setCurrentBusiness.mock.calls.flat()).toEqual(chosen);
    });

    test('an owner of several businesses is asked which one', async () => {
        const person = signedIn({ owner: true }, { currentBizId: null, businesses: [{ id: 'biz-1' }, { id: 'biz-2' }] });
        await expect(person.goesTo()).resolves.toBe('/select-business');
        expect(person.setCurrentBusiness).not.toHaveBeenCalled();
    });

    test('an owner opens the cabinet even if their businesses could not be read or chosen', async () => {
        const unread = signedIn({ owner: true });
        unread.fetchCurrentBusinessState.mockRejectedValue(new Error('down'));
        await expect(unread.goesTo()).resolves.toBe('/dashboard');
        expect(unread.warn).toHaveBeenCalledWith('fetchCurrentBusinessState failed', expect.any(Error));

        const unsaved = signedIn({ owner: true }, { currentBizId: null, businesses: [{ id: 'biz-1' }] });
        unsaved.setCurrentBusiness.mockRejectedValue(new Error('down'));
        await expect(unsaved.goesTo()).resolves.toBe('/dashboard');
        await new Promise((resolve) => { setImmediate(resolve); });
        expect(unsaved.warn).toHaveBeenCalledWith('setCurrentBusiness failed', expect.any(Error));
    });

    test('an account that could not be read stays on the home page', async () => {
        const unread = signedIn(null);
        await expect(unread.goesTo()).resolves.toBe('/');
        expect(unread.fetchCurrentBusinessState).not.toHaveBeenCalled();
    });
});
