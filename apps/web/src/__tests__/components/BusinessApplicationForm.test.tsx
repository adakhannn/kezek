/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { BusinessApplicationForm } from '@/app/business/apply/BusinessApplicationForm';

const fetchMock = jest.fn();

function renderForm(props: React.ComponentProps<typeof BusinessApplicationForm>) {
    return render(
        <LanguageProvider>
            <BusinessApplicationForm {...props} />
        </LanguageProvider>,
    );
}

describe('BusinessApplicationForm categories', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({
            ok: true,
            json: async () => ({ ok: true }),
        });
        global.fetch = fetchMock;
        window.localStorage.clear();
        document.cookie = 'kezek_lang=ru; path=/';
    });

    it('prefills account contacts without asking for a fixed city', () => {
        renderForm({
            categories: [],
            initialValues: {
                contact_name: 'Аккаунт владельца',
                phone: '+996770574029',
                email: 'owner@example.com',
            },
        });

        expect((screen.getByLabelText('Ваше имя') as HTMLInputElement).value).toBe('Аккаунт владельца');
        expect((screen.getByLabelText('Телефон') as HTMLInputElement).value).toBe('+996770574029');
        expect((screen.getByLabelText('Email (необязательно)') as HTMLInputElement).value).toBe('owner@example.com');
        expect((screen.getByLabelText('Email (необязательно)') as HTMLInputElement).required).toBe(false);
        expect(screen.queryByLabelText('Город')).toBeNull();
    });

    it('submits the slug of an existing system category', async () => {
        const { container } = renderForm({
            categories: [{ slug: 'barbershop', name: 'Барбершоп' }],
        });

        fireEvent.change(screen.getByLabelText('Категория бизнеса'), { target: { value: 'barbershop' } });
        fireEvent.submit(container.querySelector('form')!);

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        const request = fetchMock.mock.calls[0][1] as RequestInit;
        const body = JSON.parse(String(request.body));
        expect(body).toMatchObject({ category: 'barbershop' });
        expect(body).not.toHaveProperty('city');
    });

    it('allows the applicant to propose a missing category', async () => {
        const { container } = renderForm({
            categories: [{ slug: 'barbershop', name: 'Барбершоп' }],
        });

        fireEvent.change(screen.getByLabelText('Категория бизнеса'), {
            target: { value: '__propose_category__' },
        });
        fireEvent.change(screen.getByLabelText('Предложите новую категорию'), {
            target: { value: 'Груминг-салон' },
        });
        fireEvent.submit(container.querySelector('form')!);

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        const request = fetchMock.mock.calls[0][1] as RequestInit;
        expect(JSON.parse(String(request.body))).toMatchObject({ category: 'Груминг-салон' });
    });

    it('explains how to proceed when the business already exists', async () => {
        window.localStorage.setItem('kezek_lang', 'en');
        document.cookie = 'kezek_lang=en; path=/';
        fetchMock.mockResolvedValueOnce({
            ok: false,
            json: async () => ({ ok: false, code: 'business_exists' }),
        });
        const { container } = renderForm({
            categories: [{ slug: 'barbershop', name: 'Barbershop' }],
        });

        fireEvent.change(screen.getByLabelText('Business category'), {
            target: { value: 'barbershop' },
        });
        fireEvent.submit(container.querySelector('form')!);

        await waitFor(() => {
            expect(screen.getByText(
                'A business with this name already exists in Kezek. Request owner access instead of creating a duplicate listing.',
            )).toBeTruthy();
        });
    });
});

describe('BusinessApplicationForm limit errors (security package 3A)', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        global.fetch = fetchMock;
        window.localStorage.clear();
    });

    async function submitWith(locale: 'ru' | 'ky' | 'en', response: { json: () => Promise<unknown>; headers?: Headers }) {
        window.localStorage.setItem('kezek_lang', locale);
        document.cookie = `kezek_lang=${locale}; path=/`;
        fetchMock.mockResolvedValueOnce({ ok: false, ...response });
        const { container } = renderForm({ categories: [{ slug: 'barbershop', name: 'Barbershop' }] });
        fireEvent.change(container.querySelector('select')!, { target: { value: 'barbershop' } });
        fireEvent.submit(container.querySelector('form')!);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    }

    it('rate_limited shows the wait in whole minutes from retryAfter', async () => {
        await submitWith('en', { json: async () => ({ ok: false, code: 'rate_limited', retryAfter: 125 }) });
        expect(await screen.findByText('Too many applications. Try again in 3 min.')).toBeTruthy();
    });

    it('rate_limited falls back to the Retry-After header, then to 1 minute', async () => {
        await submitWith('ru', { json: async () => ({ ok: false, code: 'rate_limited' }), headers: new Headers({ 'Retry-After': '3600' }) });
        expect(await screen.findByText('Слишком много заявок. Повторите через 60 мин.')).toBeTruthy();
    });

    it('rate_limited without any wait says 1 minute', async () => {
        await submitWith('ky', { json: async () => ({ ok: false, code: 'rate_limited' }) });
        expect(await screen.findByText('Өтө көп арыз жөнөтүлдү. 1 мүнөттөн кийин кайталаңыз.')).toBeTruthy();
    });

    it('payload_too_large asks to shorten the comment', async () => {
        await submitWith('en', { json: async () => ({ ok: false, code: 'payload_too_large' }) });
        expect(await screen.findByText('The application is too large. Shorten the comment and send it again.')).toBeTruthy();
    });
});
