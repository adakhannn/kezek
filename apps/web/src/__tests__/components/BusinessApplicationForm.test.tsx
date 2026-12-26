/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { BusinessApplicationForm } from '@/app/business/apply/BusinessApplicationForm';

const fetchMock = jest.fn();
const onSent = jest.fn();
type Props = React.ComponentProps<typeof BusinessApplicationForm>;
const ACCOUNT = { contact_name: 'Гульмира', phone: '+996770574029' };
const LIST = [{ slug: 'barbershop', name: 'Барбершоп' }];

function renderForm(props: Partial<Props> = {}) {
    return render(
        <LanguageProvider>
            <BusinessApplicationForm categories={LIST} initialValues={ACCOUNT} onSent={onSent} {...props} />
        </LanguageProvider>,
    );
}
const send = (container: HTMLElement) => fireEvent.submit(container.querySelector('form')!);
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sentBody = () => JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));

function useLocale(locale: 'ru' | 'ky' | 'en') {
    window.localStorage.setItem('kezek_lang', locale);
    document.cookie = `kezek_lang=${locale}; path=/`;
}

beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, id: 'app-1' }) });
    global.fetch = fetchMock;
    onSent.mockReset();
    window.localStorage.clear();
    useLocale('ru');
});

describe('BusinessApplicationForm', () => {
    it('asks four things; the account has already answered two', () => {
        const { container } = renderForm();

        expect((screen.getByLabelText('Ваше имя') as HTMLInputElement).value).toBe('Гульмира');
        expect((screen.getByLabelText('Телефон') as HTMLInputElement).value).toBe('770 574 029');
        expect([...container.querySelectorAll('input[required], select[required]')]).toHaveLength(4);
        expect(screen.queryByLabelText(/email/i)).toBeNull();
        expect(container.querySelector('details')?.open).toBe(false);
    });

    it('says under each field what is missing and goes to the first one', async () => {
        const { container } = renderForm({ initialValues: {} });
        send(container);

        expect(screen.getByText('Введите название бизнеса.')).toBeTruthy();
        expect(screen.getByText('Выберите вид услуг.')).toBeTruthy();
        expect(screen.getByText('Введите ваше имя.')).toBeTruthy();
        expect(screen.getByText('Введите номер телефона.')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Название бизнеса')));

        fill('Название бизнеса', 'Салон');
        expect(screen.queryByText('Введите название бизнеса.')).toBeNull();
    });

    it('does not send an unfinished phone', () => {
        const { container } = renderForm();
        fill('Название бизнеса', 'Салон');
        fill('Вид услуг', 'barbershop');
        fill('Телефон', '770 57');
        send(container);

        expect(screen.getByText(/Введите 9 цифр после \+996/)).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends the slug of a listed category and tells the page what was sent', async () => {
        const { container } = renderForm();
        fill('Название бизнеса', ' Салон Гульмира ');
        fill('Вид услуг', 'barbershop');
        fill('Instagram', '@salon');
        send(container);

        await waitFor(() => expect(onSent).toHaveBeenCalledWith({ id: 'app-1', business_name: 'Салон Гульмира', category: 'barbershop' }));
        expect(sentBody()).toMatchObject({ contact_name: 'Гульмира', phone: '+996770574029', category: 'barbershop', instagram: '@salon' });
        expect(sentBody()).not.toHaveProperty('email');
        expect(sentBody()).not.toHaveProperty('city');
    });

    it('takes services that are not in the list in the person’s own words', async () => {
        const { container } = renderForm();
        fill('Название бизнеса', 'Пушок');
        fill('Вид услуг', '__propose_category__');
        send(container);
        expect(screen.getByText('Напишите, какие у вас услуги.')).toBeTruthy();

        fill('Какие у вас услуги', 'Груминг-салон');
        send(container);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(sentBody()).toMatchObject({ category: 'Груминг-салон' });
    });

    it('starts from what a declined application said', () => {
        renderForm({ initialValues: { ...ACCOUNT, business_name: 'Салон', category: 'barbershop' } });
        expect((screen.getByLabelText('Название бизнеса') as HTMLInputElement).value).toBe('Салон');
        expect((screen.getByLabelText('Вид услуг') as HTMLSelectElement).value).toBe('barbershop');
    });

    it('starts from the person’s own words when the category is not in the list', () => {
        renderForm({ initialValues: { ...ACCOUNT, category: 'Груминг-салон' } });
        expect((screen.getByLabelText('Какие у вас услуги') as HTMLInputElement).value).toBe('Груминг-салон');
    });

    it.each([['ky', 'Каш жана кирпик'], ['en', 'Brows and lashes']] as const)('names the categories in %s', (locale, name) => {
        useLocale(locale);
        renderForm({ categories: [{ slug: 'brovi-resnitsy', name: 'Брови и ресницы' }] });
        expect(screen.getByRole('option', { name })).toBeTruthy();
    });
});

describe('BusinessApplicationForm refusals', () => {
    async function submitWith(locale: 'ru' | 'ky' | 'en', response: { json: () => Promise<unknown>; headers?: Headers }) {
        useLocale(locale);
        fetchMock.mockResolvedValueOnce({ ok: false, ...response });
        const { container } = renderForm({ initialValues: { ...ACCOUNT, business_name: 'Салон', category: 'barbershop' } });
        send(container);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    }

    it('leads to owner access when the business is already there', async () => {
        await submitWith('en', { json: async () => ({ ok: false, code: 'business_exists' }) });
        expect(await screen.findByText('A business with this name is already on Kelchi. If it is yours, request owner access.')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Request owner access' }).getAttribute('href')).toBe('/business/owner-apply');
        expect(onSent).not.toHaveBeenCalled();
    });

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
