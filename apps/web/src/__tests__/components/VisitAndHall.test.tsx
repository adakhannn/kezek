/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { clientQueueRu } from '@/app/_components/i18n/dictionaries/clientQueue.ru';
import { HallClient } from '@/app/h/[branch]/HallClient';
import { VisitClient } from '@/app/v/[token]/VisitClient';
import type { Hall } from '@/lib/hallPage';

const mockTexts = clientQueueRu as Record<string, string>;
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }), usePathname: () => '/' }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => mockTexts[key] ?? fallback ?? key }),
}));

const TOKEN = 'k'.repeat(43);
const visit = {
    own_visit: false, start_at: '2027-01-03T09:00:00+00:00', tz: 'Asia/Bishkek', business: { name: 'Салон Ак', slug: 'salon-ak' },
    staff_name: 'Азиз', services: [{ id: 's', name_ru: 'Стрижка' }],
};
const answer = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body });
let fetchMock: jest.Mock;
beforeEach(() => { fetchMock = jest.fn(); global.fetch = fetchMock as unknown as typeof fetch; window.history.replaceState(null, '', '/'); });

describe('the page behind the QR of a visit', () => {
    test('whoever is signed out signs in first and comes back to the same visit', () => {
        render(<VisitClient token={TOKEN} initial={{ status: 'open', ...visit }} signedIn={false} />);
        expect(screen.getByTestId('visit-sign-in').getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent(`/v/${TOKEN}`)}`);
        expect(screen.getByText('Азиз · 15:00')).toBeTruthy();
        expect(screen.queryByTestId('visit-save')).toBeNull();
    });

    test('a press keeps the visit, and the next booking is one step away', async () => {
        fetchMock.mockReturnValue(answer(200, { ok: true, data: { status: 'yours', ...visit } }));
        render(<VisitClient token={TOKEN} initial={{ status: 'open', ...visit }} signedIn />);
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('visit-save'));
        expect(await screen.findByText(clientQueueRu['queue.visit.yours'])).toBeTruthy();
        expect(screen.getByTestId('visit-again').getAttribute('href')).toBe('/b/salon-ak');
    });

    test('somebody was first, and the master who scans their own code', async () => {
        fetchMock.mockReturnValue(answer(409, { ok: false, error: 'visit_taken' }));
        const { unmount } = render(<VisitClient token={TOKEN} initial={{ status: 'open', ...visit }} signedIn />);
        fireEvent.click(screen.getByTestId('visit-save'));
        expect(await screen.findByText(clientQueueRu['queue.visit.taken'])).toBeTruthy();
        unmount();
        render(<VisitClient token={TOKEN} initial={{ status: 'open', ...visit, own_visit: true }} signedIn />);
        expect(screen.getByText(clientQueueRu['queue.visit.own'])).toBeTruthy();
        expect(screen.queryByTestId('visit-save')).toBeNull();
    });
});

describe('the page behind the QR of the hall', () => {
    const BRANCH = 'b0000000-0000-4000-8000-0000000000c1';
    const hall: Hall = {
        bizId: 'biz', slug: 'salon-ak', name: 'Салон Ак', timezone: 'Asia/Bishkek', bookable: true, branch: { id: BRANCH, name: 'Центр' }, several: false,
        bookHref: '/b/salon-ak?branch=000000c1', staff: [], services: [{ id: 's', name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, branch_id: BRANCH }],
    };
    const queue = (open_staff: number, enabled = true) => fetchMock.mockReturnValue(answer(200, { ok: true, data: { enabled, requires_shift: true, branches: [{ branch_id: BRANCH, open_staff, needs_location: false }] } }));

    test('«Сейчас» joins the queue, after a sign-in that leads back here; «На время» is the ordinary booking', async () => {
        queue(1);
        render(<HallClient hall={hall} signedIn={false} />);
        expect((await screen.findByTestId('hall-sign-in')).getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent(`/h/${BRANCH}?queue=1`)}`);
        expect(screen.getByTestId('hall-time-open').getAttribute('href')).toBe('/b/salon-ak?branch=000000c1');
    });

    test('whoever is signed in chooses the service here', async () => {
        queue(1);
        render(<HallClient hall={hall} signedIn />);
        fireEvent.click(await screen.findByTestId('hall-now-open'));
        expect(screen.getByRole('checkbox', { name: /Стрижка/ })).toBeTruthy();
    });

    test.each([['the queue is off', 1, false], ['nobody is on shift', 0, true]])('%s: the client goes to the master', async (_, open, enabled) => {
        queue(open, enabled);
        render(<HallClient hall={hall} signedIn />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(screen.getByText(clientQueueRu['queue.hall.ask'])).toBeTruthy();
        expect(screen.queryByTestId('hall-now-open')).toBeNull();
    });
});
