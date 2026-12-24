/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import StaffDetailPageClient from '@/app/dashboard/staff/[id]/StaffDetailPageClient';

/* «Принимает живую очередь» in the master's card (docs/WALK_IN_QUEUE.md §5): there only while the queue is on in the business. */

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback: string) => staffRu[key as keyof typeof staffRu] ?? fallback }),
}));
jest.mock('@/app/dashboard/staff/[id]/StaffServicesEditor', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/dashboard/staff/[id]/DangerActions', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/dashboard/staff/[id]/TransferStaffDialog', () => ({ __esModule: true, default: () => null }));

const fetchMock = jest.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: {} }) }));
const show = (walkIn: { accepts: boolean } | null) => render(<StaffDetailPageClient
    staff={{ id: 'staff', full_name: 'Айгуль', email: null, phone: null, branch_id: 'branch', is_active: true, percent_master: 60, percent_salon: 40, hourly_rate: null }}
    branches={[{ id: 'branch', name: 'Центр', is_active: true }]} reviews={[]} walkIn={walkIn}
    ratingWeights={{ reviews: 35, productivity: 25, loyalty: 20, discipline: 20, windowDays: 45 }}
/>);
const toggle = () => screen.queryByRole('checkbox', { name: new RegExp(staffRu['staff.form.walkIn.label']) }) as HTMLInputElement | null;
const save = async () => {
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    return JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>;
};

beforeEach(() => {
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
});

test('a master who works by booking only is taken out of the queue', async () => {
    show({ accepts: true });
    expect(toggle()?.checked).toBe(true);
    expect(screen.getByText(staffRu['staff.form.walkIn.hint'])).toBeTruthy();
    fireEvent.click(toggle()!);
    expect(await save()).toMatchObject({ full_name: 'Айгуль', walk_in_enabled: false });
});

test('a business without the queue is not asked, and the saved choice stays as it is', async () => {
    show(null);
    expect(toggle()).toBeNull();
    expect(await save()).not.toHaveProperty('walk_in_enabled');
});
