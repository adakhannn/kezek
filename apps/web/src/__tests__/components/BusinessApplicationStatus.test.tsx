/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { BusinessApplicationFlow, type MyBusinessApplication } from '@/app/business/apply/BusinessApplicationStatus';

const fetchMock = jest.fn();

function answer(application: MyBusinessApplication | null) {
    return { ok: true, json: async () => ({ ok: true, application }) };
}

const pending: MyBusinessApplication = {
    id: 'app-1',
    status: 'pending',
    created_at: '2026-11-20T09:00:00.000Z',
    reviewed_at: null,
    business_name: 'Салон Ош',
    category: 'barbershop',
    rejection_reason: null,
    business: null,
};

function renderFlow() {
    return render(
        <LanguageProvider>
            <BusinessApplicationFlow
                categories={[{ slug: 'barbershop', name: 'Барбершоп' }]}
                initialValues={{ contact_name: 'Ада', phone: '+996555123456' }}
            />
        </LanguageProvider>,
    );
}

describe('/business/apply application states', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        global.fetch = fetchMock;
        window.localStorage.clear();
        document.cookie = 'kezek_lang=ru; path=/';
    });

    it('shows the form when there is no application', async () => {
        fetchMock.mockResolvedValueOnce(answer(null));
        renderFlow();

        expect(await screen.findByRole('button', { name: 'Отправить заявку' })).toBeTruthy();
        expect(fetchMock).toHaveBeenCalledWith('/api/business-applications', expect.objectContaining({ cache: 'no-store' }));
    });

    it('shows a pending application with its date and hides the form', async () => {
        fetchMock.mockResolvedValueOnce(answer(pending));
        renderFlow();

        expect(await screen.findByRole('heading', { name: 'Заявка на рассмотрении' })).toBeTruthy();
        expect(screen.getByText('Отправлена 20 ноября 2026 г.')).toBeTruthy();
        expect(screen.getByText(/свяжется с вами по телефону или в мессенджере/)).toBeTruthy();
        expect(screen.getByText('Барбершоп')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();
    });

    it('offers the business dashboard after approval', async () => {
        fetchMock.mockResolvedValueOnce(answer({ ...pending, status: 'approved', business: { id: 'biz-1', slug: 'salon-osh' } }));
        renderFlow();

        expect(await screen.findByRole('heading', { name: 'Бизнес подключён' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Открыть кабинет' }).getAttribute('href')).toBe('/dashboard');
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();
    });

    it('shows the rejection reason and opens the form again on request', async () => {
        fetchMock.mockResolvedValueOnce(answer({ ...pending, status: 'rejected', rejection_reason: 'Нет ссылки на салон' }));
        renderFlow();

        expect(await screen.findByRole('heading', { name: 'Заявка отклонена' })).toBeTruthy();
        expect(screen.getByText('Причина: Нет ссылки на салон')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Подать новую заявку' }));
        expect(screen.getByRole('button', { name: 'Отправить заявку' })).toBeTruthy();
    });

    it('shows a load error with a retry', async () => {
        fetchMock
            .mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false, error: 'internal' }) })
            .mockResolvedValueOnce(answer(pending));
        renderFlow();

        expect(await screen.findByText('Не удалось загрузить статус заявки')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
        expect(await screen.findByRole('heading', { name: 'Заявка на рассмотрении' })).toBeTruthy();
    });

    it('after sending, shows the pending status instead of the form', async () => {
        fetchMock
            .mockResolvedValueOnce(answer(null))
            .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 'app-1' }) })
            .mockResolvedValueOnce(answer(pending));
        const { container } = renderFlow();

        await screen.findByRole('button', { name: 'Отправить заявку' });
        fireEvent.change(screen.getByLabelText('Название бизнеса'), { target: { value: 'Салон Ош' } });
        fireEvent.change(screen.getByLabelText('Категория бизнеса'), { target: { value: 'barbershop' } });
        fireEvent.change(screen.getByLabelText('Instagram'), { target: { value: '@salon_osh' } });
        fireEvent.submit(container.querySelector('form')!);

        expect(await screen.findByRole('heading', { name: 'Заявка на рассмотрении' })).toBeTruthy();
        expect(screen.getByText('Заявка отправлена')).toBeTruthy();
        const body = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body));
        expect(body).toMatchObject({ business_name: 'Салон Ош', instagram: '@salon_osh', email: '' });
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    });

    it('accepts an Instagram handle: the field is not a URL input', async () => {
        fetchMock.mockResolvedValueOnce(answer(null));
        renderFlow();

        const instagram = await screen.findByLabelText('Instagram');
        expect(instagram.getAttribute('type')).not.toBe('url');
        expect(screen.getByLabelText('2ГИС').getAttribute('type')).not.toBe('url');
    });
});
