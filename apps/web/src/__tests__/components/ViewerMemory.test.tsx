/** @jest-environment jsdom */
import { act, render } from '@testing-library/react';
import type { ReactElement } from 'react';

import { ViewerKeeper } from '@/app/_components/ViewerKeeper';
import { ViewerMemory } from '@/app/_components/ViewerMemory';
import { readAudienceChoice } from '@/lib/clientAudience';
import { getShellViewer } from '@/lib/shellViewer';
import { getViewer } from '@/lib/viewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';
import { viewerToText, type RememberedViewer } from '@/lib/viewerMemory';

// The page is drawn from memory; the answer of the database follows it, is remembered, and corrects what has changed (W-007).
const mockRouter = { refresh: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/lib/clientAudience', () => ({ readAudienceChoice: jest.fn() }));
jest.mock('@/lib/shellViewer', () => ({ getShellViewer: jest.fn() }));
jest.mock('@/lib/viewer', () => ({ getViewer: jest.fn(), isViewerKnown: (viewer: { known: boolean }) => viewer.known }));
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: jest.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';
const memory: RememberedViewer = {
    userId: ME, accountLabel: 'Айгуль', reminder: null, audience: 'women',
    roles: { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false },
};
const remembered = () => decodeURIComponent(document.cookie);
const address = window.location;

beforeEach(() => {
    jest.clearAllMocks();
    for (const name of ['kezek_viewer', 'kezek_visit_ahead']) document.cookie = `${name}=; path=/; max-age=0`;
});
afterEach(() => { Object.defineProperty(window, 'location', { configurable: true, value: address }); });

describe('the keeper in the browser', () => {
    const text = viewerToText(memory);
    const owner = viewerToText({ ...memory, roles: { ...memory.roles, hasDashboard: true } });
    async function keep(shown: string | null, truth: Promise<string | null | undefined>) {
        let view!: ReturnType<typeof render>;
        await act(async () => { view = render(<ViewerKeeper shown={shown} truth={truth} />); });
        return view;
    }

    test('the page has waited for the truth: it is remembered, and nothing is drawn again', async () => {
        await keep(null, Promise.resolve(text));
        expect(remembered()).toBe(`kezek_viewer=${text}`);
        expect(mockRouter.refresh).not.toHaveBeenCalled();
    });

    test('the memory was right: nothing is drawn again', async () => {
        await keep(text, Promise.resolve(text));
        expect(mockRouter.refresh).not.toHaveBeenCalled();
    });

    test('a cabinet has been opened since: remembered, and the page is drawn again once', async () => {
        await keep(text, Promise.resolve(owner));
        expect(remembered()).toBe(`kezek_viewer=${owner}`);
        expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    });

    test('the session has been ended on another device: the name goes from the page and from the browser', async () => {
        document.cookie = `kezek_viewer=${encodeURIComponent(text)}; path=/`;
        document.cookie = `kezek_visit_ahead=${ME}~1798686000; path=/`;
        await keep(text, Promise.resolve(null));
        expect(document.cookie).toBe('kezek_viewer=-; kezek_visit_ahead=-');
        expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    });

    // The session is still there while that page is being drawn, and the answer to it has just taken away what this browser remembered.
    test('nobody is remembered on the page of signing out', async () => {
        Object.defineProperty(window, 'location', { configurable: true, value: { pathname: '/auth/sign-out', protocol: 'https:' } });
        await keep(null, Promise.resolve(text));
        expect(document.cookie).toBe('');
    });

    test('nobody could tell, or the connection was cut: what is remembered stays, and so does the page', async () => {
        document.cookie = `kezek_viewer=${encodeURIComponent(text)}; path=/`;
        await keep(text, Promise.resolve(undefined));
        await keep(text, Promise.reject(new Error('Connection closed.')));
        expect(remembered()).toBe(`kezek_viewer=${text}`);
        expect(mockRouter.refresh).not.toHaveBeenCalled();
    });

    test('an answer that comes after the page has gone changes nothing', async () => {
        let come: (value: string) => void = () => {};
        const view = await keep(text, new Promise((resolve) => { come = resolve; }));
        view.unmount();
        await act(async () => { come(owner); });
        expect(document.cookie).toBe('');
        expect(mockRouter.refresh).not.toHaveBeenCalled();
    });
});

describe('what the server sends after the page', () => {
    type Sent = { shown: string | null; truth: Promise<string | null | undefined> };
    const sent = async () => (await ViewerMemory() as ReactElement<Sent>).props;
    function person({ known = true, viewer = { status: 'signed-in', ...memory } as unknown, drawnFrom = null as RememberedViewer | null } = {}) {
        jest.mocked(getViewer).mockResolvedValue({ known } as never);
        jest.mocked(getShellViewer).mockResolvedValue(viewer as never);
        jest.mocked(readAudienceChoice).mockResolvedValue('men');
        jest.mocked(getViewerAtHand).mockResolvedValue({ viewer, memory: drawnFrom } as never);
    }

    test('the present state with the present side; and what the page was drawn from', async () => {
        person({ drawnFrom: memory });
        const { shown, truth } = await sent();
        expect(shown).toBe(viewerToText(memory));
        await expect(truth).resolves.toBe(viewerToText({ ...memory, audience: 'men' }));
        person();
        await expect(sent()).resolves.toMatchObject({ shown: null });
    });

    test('the page does not wait for it', async () => {
        person({ drawnFrom: memory });
        jest.mocked(getViewer).mockReturnValue(new Promise(() => undefined));
        await expect(sent()).resolves.toMatchObject({ shown: viewerToText(memory) });
    });

    test('nobody is signed in: null; nobody could tell: nothing to remember', async () => {
        person({ viewer: { status: 'anonymous' } });
        await expect((await sent()).truth).resolves.toBeNull();
        person({ known: false, viewer: { status: 'signed-in', ...memory } });
        await expect((await sent()).truth).resolves.toBeUndefined();
    });
});
