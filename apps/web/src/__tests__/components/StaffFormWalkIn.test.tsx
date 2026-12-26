/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import StaffDetailPageClient from '@/app/dashboard/staff/[id]/StaffDetailPageClient';

/* The form of the master's card. «Принимает живую очередь» (docs/WALK_IN_QUEUE.md §5) is there only while the queue is on in the business. */

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push, replace: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});
jest.mock('@/app/dashboard/staff/[id]/StaffServicesEditor', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/dashboard/staff/[id]/DangerActions', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/dashboard/staff/[id]/TransferStaffDialog', () => ({ __esModule: true, default: () => null }));

const saved = { ok: true, status: 200, json: async (): Promise<unknown> => ({ ok: true, data: {} }) };
const fetchMock = jest.fn(async (..._args: unknown[]) => saved);
const show = (walkIn: { accepts: boolean } | null) => render(<StaffDetailPageClient
    staff={{ id: 'staff', full_name: 'Айгуль', email: null, phone: null, branch_id: 'branch', is_active: true, percent_master: 60, percent_salon: 40, hourly_rate: null }}
    branches={[{ id: 'branch', name: 'Центр', is_active: true }]} reviews={[]} walkIn={walkIn}
    access={{ has_account: true, own: false, account: null, invited: false, link: null }}
/>);
const toggle = () => screen.queryByRole('checkbox', { name: new RegExp(staffRu['staff.form.walkIn.label']) }) as HTMLInputElement | null;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = () => act(async () => { fireEvent.submit(document.querySelector('form')!); });
const save = async () => {
    await press();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    return JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>;
};

beforeEach(() => {
    push.mockClear();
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
    expect(push).toHaveBeenCalledWith('/dashboard/staff');
});

test('one share is typed, the other follows it; the card stays active and in its branch', async () => {
    show(null);
    type('Доля мастера, %', '55,5');
    expect(screen.getByText(/Бизнесу останется 44\.5%/)).toBeTruthy();
    type('Ставка за час, сом (необязательно)', '150');
    expect(await save()).toEqual({
        full_name: 'Айгуль', email: null, phone: null, branch_id: 'branch', is_active: true, percent_master: 55.5, percent_salon: 44.5, hourly_rate: 150,
    });
});

test('what is wrong is said under its field, and nothing is sent', async () => {
    show(null);
    type('Имя', ' ');
    type('E-mail', 'почта');
    type('Доля мастера, %', '120');
    type('Ставка за час, сом (необязательно)', '0');
    await press();
    for (const text of ['Укажите имя.', 'Проверьте адрес почты.', 'Доля мастера: число от 0 до 100.', 'Ставка должна быть больше нуля. Если её нет, оставьте поле пустым.']) {
        expect(screen.getByText(text)).toBeTruthy();
    }
    expect(fetchMock).not.toHaveBeenCalled();
});

test('a refusal is told in the words of the server', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ ok: false, error: 'conflict', message: 'Телефон уже у другого мастера.' }) });
    show(null);
    await save();
    expect(await screen.findByText('Телефон уже у другого мастера.')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
});
