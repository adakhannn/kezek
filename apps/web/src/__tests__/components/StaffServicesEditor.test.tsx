/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { commonRu } from '@/app/_components/i18n/dictionaries/common.ru';
import { servicesRu } from '@/app/_components/i18n/dictionaries/services.ru';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import ServiceMastersEditor from '@/app/dashboard/services/[id]/ServiceMastersEditor';
import StaffServicesEditor from '@/app/dashboard/staff/[id]/StaffServicesEditor';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback: string) => ({ ...commonRu, ...servicesRu, ...staffRu } as Record<string, string>)[key] ?? fallback }),
}));
const mockAnswers: Record<string, { data: unknown[] | null; error: unknown }> = {};
jest.mock('@/lib/supabaseClient', () => ({
    supabase: {
        from: (table: string) => {
            const query = { select: () => query, eq: () => query, order: () => query, then: (done: (value: unknown) => unknown) => Promise.resolve(mockAnswers[table]).then(done) };
            return query;
        },
    },
}));

const fetchMock = jest.fn();
beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as never;
    mockAnswers.services = { data: [{ id: 'cut', name_ru: 'LIVE TEST Cut', duration_min: 60 }, { id: 'colour', name_ru: 'LIVE TEST Colour', duration_min: 90 }], error: null };
    mockAnswers.staff = { data: [{ id: 'm1', full_name: 'LIVE TEST Master' }], error: null };
    mockAnswers.service_staff = { data: [], error: null };
});
afterEach(cleanup);

it('renders a readable localized duration for an assigned service option', async () => {
    render(<StaffServicesEditor staffId="staff" staffBranchId="branch" />);
    expect(await screen.findByText('60 мин')).toBeTruthy();
    // "мин" saved through a Windows-1251 round trip, built from code points so the
    // source itself stays clean for the encoding check.
    const garbledMinutes = String.fromCharCode(0x420, 0x458, 0x420, 0x451, 0x420, 0x405);
    expect(screen.queryByText(new RegExp(garbledMinutes))).toBeNull();
    // Nothing is ticked: clients cannot book this master, and the owner is told so.
    expect(screen.getByText('Клиенты не могут записаться к этому мастеру')).toBeTruthy();
});

it('saves a tick at once, and a refused one stays as it was with the words of the server', async () => {
    render(<StaffServicesEditor staffId="staff" staffBranchId="branch" />);
    const cut = await screen.findByRole('checkbox', { name: /LIVE TEST Cut/ }) as HTMLInputElement;

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    fireEvent.click(cut);
    await waitFor(() => expect(cut.checked).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/services/cut/masters', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ staff_id: 'staff', enabled: true }) }));
    expect(screen.queryByText('Клиенты не могут записаться к этому мастеру')).toBeNull();

    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false, message: 'LIVE TEST refused' }) });
    fireEvent.click(cut);
    expect((await screen.findByRole('alert')).textContent).toBe('LIVE TEST refused');
    expect(cut.checked).toBe(true);
});

it('without services offers to add one, and a failed read is an error with a retry, not an empty list', async () => {
    mockAnswers.services = { data: [], error: null };
    const { unmount } = render(<StaffServicesEditor staffId="staff" staffBranchId="branch" />);
    expect((await screen.findByRole('link', { name: 'Добавить услугу' })).getAttribute('href')).toBe('/dashboard/services/new');
    unmount();

    mockAnswers.services = { data: null, error: { message: 'relation does not exist' } };
    render(<StaffServicesEditor staffId="staff" staffBranchId="branch" />);
    expect(await screen.findByText('Не удалось загрузить данные')).toBeTruthy();
    expect(screen.queryByText(/relation/)).toBeNull();
    mockAnswers.services = { data: [{ id: 'cut', name_ru: 'LIVE TEST Cut', duration_min: 60 }], error: null };
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('LIVE TEST Cut')).toBeTruthy();
});

it('the page of a service ticks its masters the same way', async () => {
    mockAnswers.service_staff = { data: [{ staff_id: 'm1' }], error: null };
    const { unmount } = render(<ServiceMastersEditor serviceId="cut" serviceBranchId="branch" />);
    const master = await screen.findByRole('checkbox', { name: /LIVE TEST Master/ }) as HTMLInputElement;
    expect(master.checked).toBe(true);
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    fireEvent.click(master);
    await waitFor(() => expect(master.checked).toBe(false));
    expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/services/cut/masters', expect.objectContaining({ body: JSON.stringify({ staff_id: 'm1', enabled: false }) }));
    unmount();

    mockAnswers.staff = { data: null, error: { message: 'boom' } };
    render(<ServiceMastersEditor serviceId="cut" serviceBranchId="branch" />);
    expect(await screen.findByText('Не удалось загрузить данные')).toBeTruthy();
});
