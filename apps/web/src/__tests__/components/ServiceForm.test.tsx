/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ServiceForm from '@/app/dashboard/services/ServiceForm';
import { dashboardRu } from '@/app/_components/i18n/dictionaries/dashboard.ru';
import { servicesEn } from '@/app/_components/i18n/dictionaries/services.en';
import { servicesKy } from '@/app/_components/i18n/dictionaries/services.ky';
import { servicesRu } from '@/app/_components/i18n/dictionaries/services.ru';
import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

const mockPush = jest.fn();
let mockDictionary: Record<string, string> = {};
let mockUseFallback = false;

jest.mock('next/navigation', () => ({
    useRouter: () => ({ push: mockPush }),
}));

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({
        t: (key: string, fallback?: string) => mockDictionary[key] ?? (mockUseFallback ? fallback ?? key : key),
    }),
}));

describe('ServiceForm duration', () => {
    beforeEach(() => {
        mockPush.mockReset();
        mockDictionary = {};
        mockUseFallback = false;
        global.fetch = jest.fn();
    });

    function renderForm() {
        render(
            <ServiceForm
                initial={{
                    name_ru: 'Test service',
                    name_ky: null,
                    name_en: null,
                    duration_min: 60,
                    price_from: 0,
                    price_to: 0,
                    active: true,
                    branch_id: '',
                    branch_ids: ['branch-1'],
                }}
                branches={[{ id: 'branch-1', name: 'Main branch' }]}
                apiBase="/api/services"
            />,
        );

        return screen.getByLabelText('services.form.duration') as HTMLInputElement;
    }

    it('keeps the field empty while editing instead of forcing zero', () => {
        const duration = renderForm();

        fireEvent.change(duration, { target: { value: '' } });

        expect(duration.value).toBe('');
    });

    it('normalizes a leading-zero duration to the intended number', () => {
        const duration = renderForm();

        fireEvent.change(duration, { target: { value: '' } });
        fireEvent.change(duration, { target: { value: '030' } });

        expect(duration.value).toBe('30');
        expect(duration.valueAsNumber).toBe(30);
    });

    it('submits the normalized duration as a number', async () => {
        const duration = renderForm();
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ ok: true }),
        });

        fireEvent.change(duration, { target: { value: '030' } });
        fireEvent.submit(duration.closest('form')!);

        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
        const [, request] = (global.fetch as jest.Mock).mock.calls[0];
        expect(JSON.parse(request.body)).toMatchObject({ duration_min: 30 });
        // A new service: the list shows the next launch step.
        expect(mockPush).toHaveBeenCalledWith('/dashboard/services?saved=1');
    });

    it.each([
        ['500', '', [500, 500]],
        ['', '700', [700, 700]],
        ['500', '700', [500, 700]],
        ['', '', [0, 0]],
    ])('price from «%s» to «%s» is sent as a range the server takes', async (from, to, [priceFrom, priceTo]) => {
        const duration = renderForm();
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
        fireEvent.change(screen.getByLabelText('services.form.priceFrom'), { target: { value: from } });
        fireEvent.change(screen.getByLabelText('services.form.priceTo'), { target: { value: to } });
        fireEvent.submit(duration.closest('form')!);
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toMatchObject({ price_from: priceFrom, price_to: priceTo });
    });

    it('drops the kept pages after opening the list, and not after a refusal', async () => {
        const order: string[] = [];
        const heard = () => order.push('fresh');
        mockPush.mockImplementation(() => order.push('push'));
        window.addEventListener(PAGES_CHANGED_EVENT, heard);
        const duration = renderForm();
        (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false, message: 'refused' }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
        fireEvent.submit(duration.closest('form')!);
        expect(await screen.findByText('refused')).toBeTruthy();
        expect(order).toEqual([]);
        fireEvent.submit(duration.closest('form')!);
        await waitFor(() => expect(order).toEqual(['push', 'fresh']));
        window.removeEventListener(PAGES_CHANGED_EVENT, heard);
    });
});

describe('who does a new service', () => {
    const branches = [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }];
    const masters = [
        { id: 'm1', name: 'Айгуль', branch_id: 'b1' },
        { id: 'm2', name: 'Бермет', branch_id: 'b1' },
        { id: 'm3', name: 'Чолпон', branch_id: 'b2' },
    ];
    const initial = { name_ru: 'Стрижка', duration_min: 60, price_from: 500, price_to: 0, active: true, branch_id: '', branch_ids: ['b1'] };
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const sent = () => JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
    const tick = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

    beforeEach(() => {
        mockPush.mockReset();
        mockDictionary = { ...servicesRu, ...dashboardRu };
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: { count: 1, ids: ['s1'], masters_linked: 1 } }) });
    });

    it('every master of the branch is ticked; the cleared one is not sent; another branch brings its own masters', async () => {
        render(<ServiceForm initial={initial} branches={branches} masters={masters} apiBase="/api/services" />);
        expect(tick('Айгуль').checked).toBe(true);
        expect(screen.queryByRole('checkbox', { name: /Чолпон/ })).toBeNull();
        fireEvent.click(tick('Бермет'));
        fireEvent.click(tick('Юг'));
        // Two branches: the masters say which one they are from.
        expect(tick('Чолпон Юг').checked).toBe(true);
        expect(tick('Бермет Центр').checked).toBe(false);
        save();
        await waitFor(() => expect(mockPush).toHaveBeenCalled());
        expect(sent()).toMatchObject({ active: true, branch_ids: ['b1', 'b2'], staff_ids: ['m1', 'm3'], price_from: 500, price_to: 500 });
    });

    it('without masters nothing is asked or sent, and the only branch is not a choice', async () => {
        render(<ServiceForm initial={initial} branches={[branches[0]]} apiBase="/api/services" />);
        expect(screen.queryByTestId('service-new-masters')).toBeNull();
        expect(screen.queryByRole('checkbox')).toBeNull();
        save();
        await waitFor(() => expect(mockPush).toHaveBeenCalled());
        expect(sent()).not.toHaveProperty('staff_ids');
        expect(sent().branch_ids).toEqual(['b1']);
    });

    it('a service saved without its masters leads to them and cannot be created twice', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: { count: 1, ids: ['s1'], masters_linked: null } }) });
        render(<ServiceForm initial={initial} branches={[branches[0]]} masters={masters} apiBase="/api/services" />);
        save();
        expect((await screen.findByRole('link', { name: 'Отметить мастеров' })).getAttribute('href')).toBe('/dashboard/services/s1#performers');
        expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
        expect(mockPush).not.toHaveBeenCalled();
    });

    it('a saved service has its switch, and its masters are not asked here', async () => {
        render(<ServiceForm initial={{ ...initial, id: 's1' }} branches={[branches[0]]} masters={masters} apiBase="/api/services" />);
        expect(screen.queryByTestId('service-new-masters')).toBeNull();
        fireEvent.click(tick('Активна (доступна для записи)'));
        save();
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard/services'));
        expect(sent()).toMatchObject({ service_id: 's1', active: false });
        expect(sent()).not.toHaveProperty('staff_ids');
    });

    it('the first wrong field gets the keyboard, out of the folded part too', async () => {
        render(<ServiceForm initial={{ ...initial, name_en: null }} branches={[branches[0]]} apiBase="/api/services" />);
        const folded = document.querySelector('details')!;
        expect(folded.open).toBe(false);
        fireEvent.change(screen.getByLabelText('Название (английский)'), { target: { value: 'X' } });
        save();
        await waitFor(() => expect(folded.open).toBe(true));
        expect(document.activeElement).toBe(screen.getByLabelText('Название (английский)'));
        expect(global.fetch).not.toHaveBeenCalled();
    });
});

describe('ServiceForm localized name length feedback', () => {
    beforeEach(() => {
        mockPush.mockReset();
        global.fetch = jest.fn();
    });

    const locales = [
        { locale: 'ru', dictionary: servicesRu, message: 'Введите от 2 до 100 символов' },
        { locale: 'ky', dictionary: servicesKy, message: '2ден 100гө чейин белги жазыңыз' },
        { locale: 'en', dictionary: servicesEn, message: 'Enter between 2 and 100 characters' },
        { locale: 'fallback', dictionary: {}, message: 'Введите от 2 до 100 символов' },
    ];

    for (const { locale, dictionary, message } of locales) {
        for (const field of ['nameRu', 'nameKy', 'nameEn']) {
            it.each([1, 101])(`${locale}/${field}: explains both length limits for %i characters without sending`, (length) => {
                mockDictionary = dictionary;
                mockUseFallback = locale === 'fallback';
                render(
                    <ServiceForm
                        initial={{ id: 'existing-service', name_ru: 'Original service', name_ky: 'Кыргызча кызмат', name_en: 'English service', duration_min: 1, price_from: 0, price_to: 300, active: true, branch_id: 'branch-1', branch_ids: ['branch-1'] }}
                        branches={[{ id: 'branch-1', name: 'Main branch' }]}
                        apiBase="/api/services"
                    />,
                );
                const labelKey = `services.form.${field}`;
                const fallbackLabels: Record<string, string> = { nameRu: 'Название', nameKy: 'Название (кыргызский)', nameEn: 'Название (английский)' };
                const input = screen.getByLabelText(mockDictionary[labelKey] ?? fallbackLabels[field]) as HTMLInputElement;
                const draft = 'X'.repeat(length);
                fireEvent.change(input, { target: { value: draft } });
                fireEvent.submit(input.closest('form')!);

                expect(screen.getByText(message, { exact: true })).toBeTruthy();
                expect(screen.getByText(mockDictionary['services.form.error.fixFields'] ?? 'Проверьте выделенные поля', { exact: true })).toBeTruthy();
                expect(input.value).toBe(draft);
                expect(global.fetch).not.toHaveBeenCalled();
                expect(mockPush).not.toHaveBeenCalled();
            });
        }
    }
});
