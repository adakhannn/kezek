/** @jest-environment jsdom */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { BusinessApplicationFlow, type MyBusinessApplication } from '@/app/business/apply/BusinessApplicationStatus';

const mockRouter = { refresh: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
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
const approved: MyBusinessApplication = { ...pending, status: 'approved', business: { id: 'biz-1', slug: 'salon-osh' } };

function renderFlow(props: Partial<React.ComponentProps<typeof BusinessApplicationFlow>> = {}) {
    return render(
        <LanguageProvider>
            <BusinessApplicationFlow
                categories={[{ slug: 'barbershop', name: 'Барбершоп' }]}
                initialValues={{ contact_name: 'Ада', phone: '+996555123456' }}
                {...props}
            />
        </LanguageProvider>,
    );
}

describe('/business/apply application states', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        mockRouter.refresh.mockReset();
        global.fetch = fetchMock;
        window.localStorage.clear();
        document.cookie = 'kezek_lang=ru; path=/';
    });

    it('opens on the form when the server found no application', () => {
        renderFlow({ initialApplication: null });

        expect(screen.getByRole('heading', { name: 'Подключить бизнес к Kelchi' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Отправить заявку' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Запросите доступ владельца' }).getAttribute('href')).toBe('/business/owner-apply');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('while waiting: the date, the way to hear the decision and what to prepare; no form', () => {
        renderFlow({ initialApplication: pending });

        expect(screen.getAllByRole('heading', { level: 1 }).map((title) => title.textContent)).toEqual(['Заявка на рассмотрении']);
        expect(screen.getByText('Салон Ош · Барбершоп · Отправлена 20 ноября 2026 г.')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Подключить Telegram' }).getAttribute('href')).toBe('/cabinet/profile#telegram-connection');
        expect(screen.getByRole('heading', { name: 'Пока ждёте, подготовьте' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();
    });

    it('does not offer Telegram to somebody who has it', () => {
        renderFlow({ initialApplication: pending, telegramReady: true });
        expect(screen.getByText('Решение придёт вам в Telegram.')).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Подключить Telegram' })).toBeNull();
    });

    it('shows the decision to whoever comes back to the page', async () => {
        fetchMock.mockResolvedValueOnce(answer(pending)).mockResolvedValueOnce(answer(approved));
        renderFlow({ initialApplication: pending });
        const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

        await comeBack();
        expect(screen.getByRole('heading', { name: 'Заявка на рассмотрении' })).toBeTruthy();
        expect(mockRouter.refresh).not.toHaveBeenCalled();

        await comeBack();
        expect(screen.getByRole('heading', { name: 'Бизнес подключён' })).toBeTruthy();
        expect(mockRouter.refresh).toHaveBeenCalledTimes(1);

        await comeBack();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('offers the business dashboard after approval', () => {
        renderFlow({ initialApplication: approved });

        expect(screen.getByRole('heading', { name: 'Бизнес подключён' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Открыть кабинет' }).getAttribute('href')).toBe('/dashboard');
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();
    });

    it('takes an application for one more business after approval, with an empty form (B-146)', () => {
        renderFlow({ initialApplication: approved });

        fireEvent.click(screen.getByRole('button', { name: 'Подключить ещё один бизнес' }));
        expect(screen.getByRole('button', { name: 'Отправить заявку' })).toBeTruthy();
        expect((screen.getByLabelText('Название бизнеса') as HTMLInputElement).value).toBe('');
    });

    it('shows the reason of a refusal and keeps what was typed for the new application', () => {
        renderFlow({ initialApplication: { ...pending, status: 'rejected', rejection_reason: 'Нет ссылки на салон' } });

        expect(screen.getByRole('heading', { name: 'Заявка отклонена' })).toBeTruthy();
        expect(screen.getByText('Причина: Нет ссылки на салон')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Подать новую заявку' }));
        expect(screen.getByRole('button', { name: 'Отправить заявку' })).toBeTruthy();
        expect((screen.getByLabelText('Название бизнеса') as HTMLInputElement).value).toBe('Салон Ош');
        expect((screen.getByLabelText('Вид услуг') as HTMLSelectElement).value).toBe('barbershop');
    });

    it('reads the application itself when the server could not, with a retry', async () => {
        fetchMock
            .mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false, error: 'internal' }) })
            .mockResolvedValueOnce(answer(pending));
        renderFlow();

        expect(await screen.findByText('Не удалось загрузить статус заявки')).toBeTruthy();
        expect(fetchMock).toHaveBeenCalledWith('/api/business-applications', expect.objectContaining({ cache: 'no-store' }));
        fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
        expect(await screen.findByRole('heading', { name: 'Заявка на рассмотрении' })).toBeTruthy();
    });

    it('after sending, says so at the top without asking the server again', async () => {
        fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, id: 'app-1' }) });
        const { container } = renderFlow({ initialApplication: null });

        fireEvent.change(screen.getByLabelText('Название бизнеса'), { target: { value: 'Салон Ош' } });
        fireEvent.change(screen.getByLabelText('Вид услуг'), { target: { value: 'barbershop' } });
        fireEvent.submit(container.querySelector('form')!);

        const title = await screen.findByRole('heading', { name: 'Заявка отправлена' });
        await waitFor(() => expect(document.activeElement).toBe(title));
        expect(screen.getByText(/^Салон Ош · Барбершоп · Отправлена /)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Отправить заявку' })).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    });
});
