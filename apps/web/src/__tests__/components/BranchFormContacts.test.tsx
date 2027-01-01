/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import BranchForm from '@/app/dashboard/branches/BranchForm';

const push = jest.fn();
const fetchMock = jest.fn();

jest.mock('next/navigation', () => ({
    useRouter: () => ({ push }),
}));

jest.mock('@/components/map/BranchMapPicker', () => ({
    BranchMapPicker: ({ onAddress, onSearching }: { onAddress?: (address: string) => void; onSearching?: (searching: boolean) => void }) => (
        <>
            <button type="button" onClick={() => onAddress?.('Ош, улица Навои, 5')}>Адрес с карты</button>
            <button type="button" onClick={() => onSearching?.(true)}>Ищем</button>
            <button type="button" onClick={() => onSearching?.(false)}>Нашли</button>
        </>
    ),
}));

const initial = {
    name: '',
    address: '',
    is_active: true,
    contact_phone: '',
    contact_whatsapp: '',
    contact_email: '',
    website_url: '',
    inherit_business_contacts: true,
};

const businessContacts = {
    contact_phone: '+996555123456',
    contact_whatsapp: '+996700123456',
    contact_email: 'hello@business.kg',
    website_url: 'https://business.kg/',
};

describe('BranchForm inherited contacts', () => {
    beforeEach(() => {
        push.mockReset();
        fetchMock.mockReset();
        global.fetch = fetchMock;
        document.cookie = 'kezek_lang=ru; path=/';
        window.localStorage.setItem('kezek_locale', 'ru');
    });

    it('shows live business values while inheritance is enabled without copying them into the branch payload', async () => {
        fetchMock.mockResolvedValueOnce({
            ok: true,
            text: async () => JSON.stringify({ ok: true }),
        });

        render(
            <LanguageProvider>
                <BranchForm initial={initial} businessContacts={businessContacts} apiBase="/api/branches" />
            </LanguageProvider>,
        );

        expect(screen.getByDisplayValue('555 123 456')).toBeTruthy();
        expect(screen.getByDisplayValue('hello@business.kg')).toBeTruthy();
        expect(screen.getAllByText(/Наследуется от бизнеса/)).toHaveLength(4);

        const inheritance = screen.getByRole('checkbox', { name: /Использовать контакты бизнеса/ });
        fireEvent.click(inheritance);
        expect(screen.queryByDisplayValue('555 123 456')).toBeNull();
        fireEvent.click(inheritance);

        fireEvent.change(screen.getByLabelText(/Название/), { target: { value: 'Central branch' } });
        fireEvent.change(screen.getByLabelText('Адрес'), { target: { value: 'ул. Ленина, 1' } });
        fireEvent.submit(screen.getByRole('button', { name: /Сохранить/ }).closest('form')!);

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        const request = fetchMock.mock.calls[0][1] as RequestInit;
        const payload = JSON.parse(String(request.body));
        expect(payload).toMatchObject({
            inherit_business_contacts: true,
            contact_phone: '',
            contact_whatsapp: '',
            contact_email: '',
            website_url: '',
        });
    });

    it('updates the complete contact section when English is selected', async () => {
        document.cookie = 'kezek_lang=en; path=/';
        window.localStorage.setItem('kezek_locale', 'en');

        const view = render(
            <LanguageProvider>
                <BranchForm initial={initial} businessContacts={businessContacts} apiBase="/api/branches" />
            </LanguageProvider>,
        );

        expect(await screen.findByText('Branch contacts')).toBeTruthy();
        expect(screen.getByRole('checkbox', { name: /Use business contacts/ })).toBeTruthy();
        expect(screen.getByLabelText('Branch phone')).toBeTruthy();
        expect(screen.getByLabelText('Branch WhatsApp')).toBeTruthy();
        expect(screen.getByLabelText('Branch email')).toBeTruthy();
        expect(screen.getByLabelText('Branch website')).toBeTruthy();
        expect(view.container.textContent).not.toContain('Контакты филиала');
        expect(view.container.textContent).not.toContain('Использовать контакты бизнеса');
    });
});

describe('a new branch in one short form', () => {
    const saved = (data: object) => ({ ok: true, text: async () => JSON.stringify({ ok: true, data }) });
    const form = (extra: object = {}) => render(
        <LanguageProvider><BranchForm initial={{ ...initial, ...extra }} businessContacts={businessContacts} apiBase="/api/branches" /></LanguageProvider>,
    );
    const save = () => fireEvent.click(screen.getByRole('button', { name: /Сохранить/ }));
    const sent = () => JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));

    beforeEach(() => {
        push.mockReset();
        fetchMock.mockReset();
        global.fetch = fetchMock;
        document.cookie = 'kezek_lang=ru; path=/';
        window.localStorage.setItem('kezek_locale', 'ru');
    });

    it('asks for the name and the address, puts the keyboard on the first of them, and lets a visiting master go without an address', async () => {
        fetchMock.mockResolvedValue(saved({ id: 'b1', schedule_saved: true }));
        form();
        expect(screen.queryByLabelText(/Адреса нет/)).toBeNull();
        save();
        expect(screen.getByText('Впишите название филиала.')).toBeTruthy();
        expect(screen.getByText('Впишите адрес: клиенты увидят, куда прийти.')).toBeTruthy();
        await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Название')));
        fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Центр' } });
        fireEvent.click(screen.getByLabelText('Адреса нет: работаем на выезде'));
        // The map does not argue with that.
        fireEvent.click(screen.getByRole('button', { name: 'Адрес с карты' }));
        save();
        await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/branches'));
        expect(sent()).toMatchObject({ name: 'Центр', address: '', is_active: true });
        expect(sent().schedule).toHaveLength(7);
    });

    it('is not saved while its address is being looked for', () => {
        form({ name: 'Центр', address: 'ул. Ленина, 1' });
        const button = screen.getByRole<HTMLButtonElement>('button', { name: /Сохранить/ });
        fireEvent.click(screen.getByRole('button', { name: 'Ищем' }));
        expect(button.disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Нашли' }));
        expect(button.disabled).toBe(false);
    });

    it('the address of the map answers the question about the address', async () => {
        fetchMock.mockResolvedValue(saved({ id: 'b1', schedule_saved: true }));
        form({ name: 'Центр' });
        save();
        expect(screen.getByText('Впишите адрес: клиенты увидят, куда прийти.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Адрес с карты' }));
        expect(screen.queryByText('Впишите адрес: клиенты увидят, куда прийти.')).toBeNull();
        save();
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(sent().address).toBe('Ош, улица Навои, 5');
    });

    it('sends the hours of the week with the branch and refuses wrong ones', async () => {
        fetchMock.mockResolvedValue(saved({ id: 'b1', schedule_saved: true }));
        form({ name: 'Центр', address: 'ул. Ленина, 1' });
        fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '08:00' } });
        save();
        expect(screen.getByText('Проверьте время: начало должно быть раньше окончания.')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '18:30' } });
        fireEvent.click(screen.getByRole('button', { name: 'воскресенье' }));
        save();
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(sent().schedule[0]).toEqual({ day_of_week: 1, intervals: [{ start: '09:00', end: '18:30' }], breaks: [] });
        expect(sent().schedule[6]).toEqual({ day_of_week: 0, intervals: [], breaks: [] });
    });

    it('a branch saved without its hours leads to them and cannot be created twice', async () => {
        fetchMock.mockResolvedValue(saved({ id: 'b1', schedule_saved: false }));
        form({ name: 'Центр', address: 'ул. Ленина, 1' });
        save();
        const link = await screen.findByRole('link', { name: 'Указать часы' });
        expect(link.getAttribute('href')).toBe('/dashboard/branches/b1#hours');
        expect(screen.queryByRole('button', { name: /Сохранить/ })).toBeNull();
        expect(push).not.toHaveBeenCalled();
    });

    it('opens the folded contacts at the field with a mistake', async () => {
        form({ name: 'Центр', address: 'ул. Ленина, 1' });
        const folded = document.querySelector('details')!;
        expect(folded.open).toBe(false);
        fireEvent.change(screen.getByLabelText('Email филиала'), { target: { value: 'salon' } });
        save();
        expect(screen.getByText('Проверьте email: например, salon@mail.ru.')).toBeTruthy();
        await waitFor(() => expect(folded.open).toBe(true));
        expect(document.activeElement).toBe(screen.getByLabelText('Email филиала'));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('an existing branch has its city and switch, no second hours, and may stay without an address', async () => {
        fetchMock.mockResolvedValue(saved({ id: 'b1' }));
        form({ id: 'b1', name: 'Центр', address: null, contact_email: 'own@salon.kg' });
        expect(document.querySelector('details')!.open).toBe(true);
        expect(screen.getByTestId('branch-city')).toBeTruthy();
        expect(screen.queryByTestId('simple-hours')).toBeNull();
        fireEvent.click(screen.getByRole('checkbox', { name: /Активен/ }));
        save();
        await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/branches'));
        expect(fetchMock.mock.calls[0][0]).toBe('/api/branches/b1/update');
        expect(sent().is_active).toBe(false);
        expect(sent().schedule).toBeUndefined();
    });
});
