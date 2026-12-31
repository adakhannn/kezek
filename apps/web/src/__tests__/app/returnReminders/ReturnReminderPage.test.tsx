/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { fail, NETWORK, ok, routedFetch } from '@/__tests__/helpers/favoritesFixtures';
import { holdDate } from '@/__tests__/helpers/heldDate';
import { openView, RR_TOKEN } from '@/__tests__/helpers/returnReminderFixtures';
import robots from '@/app/robots';
import ReturnReminderPage, { generateMetadata } from '@/app/rr/[token]/page';
import { ReturnReminderClient } from '@/app/rr/[token]/ReturnReminderClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('@/app/_components/i18n/server', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { getT: async () => (key: string) => ru[key] ?? key };
});

holdDate('2026-12-10T06:00:00Z');

const VIEW = 'POST /api/return-reminders/view';
const OPT_OUT = 'POST /api/return-reminders/opt-out';

describe('/rr/[token] page', () => {
    test('noindex, no referrer, and robots keep /rr out', async () => {
        const metadata = await generateMetadata();
        expect(metadata).toMatchObject({ title: 'Пора записаться снова?', robots: { index: false, follow: false }, referrer: 'no-referrer' });
        const rules = robots().rules;
        expect((Array.isArray(rules) ? rules[0] : rules).disallow).toContain('/rr');
    });

    test('passes the token and ?stop=1 to the client', async () => {
        const element = await ReturnReminderPage({ params: Promise.resolve({ token: RR_TOKEN }), searchParams: Promise.resolve({ stop: '1' }) });
        expect(element.props).toEqual({ token: RR_TOKEN, stop: true });
        const plain = await ReturnReminderPage({ params: Promise.resolve({ token: RR_TOKEN }) });
        expect(plain.props.stop).toBe(false);
    });
});

describe('the link', () => {
    test('open: the sentence, the last visit, «Записаться» to the rebook preset; the token only in the body', async () => {
        const { calls } = routedFetch({ [VIEW]: ok(openView()) });
        render(<ReturnReminderClient token={RR_TOKEN} />);
        expect((await screen.findByTestId('return-reminder-text')).textContent)
            .toBe('Прошло 4 недели после «Стрижка» у мастера Азамат в Barber X. Записаться снова?');
        expect(screen.getByTestId('return-reminder-last-visit').textContent).toBe('Последний визит 12 нояб.');
        expect(screen.getByText('Barber X · Центр')).toBeTruthy();
        expect(screen.getByTestId('return-reminder-book').getAttribute('href')).toBe('/b/barber-x/booking?branch=b1&staff=s1&services=sv1');
        expect(calls).toEqual([{ method: 'POST', url: '/api/return-reminders/view', body: { token: RR_TOKEN } }]);
        expect(screen.getByTestId('return-reminder-stop').getAttribute('data-highlighted')).toBe('false');
    });

    test('a salon without online booking: no button', async () => {
        routedFetch({ [VIEW]: ok(openView({ rebook: null })) });
        render(<ReturnReminderClient token={RR_TOKEN} />);
        expect(await screen.findByText('Сейчас сюда нельзя записаться онлайн')).toBeTruthy();
        expect(screen.queryByTestId('return-reminder-book')).toBeNull();
    });

    test.each([
        ['invalid state', ok({ state: 'invalid' })],
        ['feature off', fail(503, 'service_unavailable')],
        ['bad token on the server', fail(400, 'validation')],
    ])('%s → «Ссылка больше не действует»', async (_name, reply) => {
        routedFetch({ [VIEW]: reply });
        render(<ReturnReminderClient token={RR_TOKEN} />);
        expect(await screen.findByText('Ссылка больше не действует')).toBeTruthy();
    });

    test('a malformed token is invalid without a request', async () => {
        const { calls } = routedFetch({ [VIEW]: ok(openView()) });
        render(<ReturnReminderClient token="short" />);
        expect(await screen.findByTestId('return-reminder-invalid')).toBeTruthy();
        expect(calls).toHaveLength(0);
    });

    test('a failed read is a load error with «Повторить», not «больше не действует»', async () => {
        const { set } = routedFetch({ [VIEW]: NETWORK });
        render(<ReturnReminderClient token={RR_TOKEN} />);
        expect(await screen.findByTestId('return-reminder-error')).toBeTruthy();
        set(VIEW, ok(openView()));
        fireEvent.click(screen.getByText('Повторить'));
        expect(await screen.findByTestId('return-reminder')).toBeTruthy();
    });
});

describe('«Больше не напоминать»', () => {
    test('?stop=1 highlights the block; «от этого салона» → «Готово», «ни от каких» stays offered', async () => {
        const { calls } = routedFetch({ [VIEW]: ok(openView()), [OPT_OUT]: ok({ state: 'opted_out' }) });
        render(<ReturnReminderClient token={RR_TOKEN} stop />);
        const block = await screen.findByTestId('return-reminder-stop');
        expect(block.getAttribute('data-highlighted')).toBe('true');
        fireEvent.click(screen.getByTestId('return-reminder-stop-business'));
        expect(await screen.findByText('Готово, больше не напомним')).toBeTruthy();
        expect(calls.find((call) => call.url === '/api/return-reminders/opt-out')?.body).toEqual({ token: RR_TOKEN, scope: 'business' });
        expect(screen.queryByTestId('return-reminder-stop-business')).toBeNull();
        fireEvent.click(screen.getByTestId('return-reminder-stop-all'));
        await waitFor(() => expect(screen.queryByTestId('return-reminder-stop-all')).toBeNull());
        expect(calls.filter((call) => call.url === '/api/return-reminders/opt-out').map((call) => (call.body as { scope: string }).scope)).toEqual(['business', 'all']);
    });

    test('already opted out of everything: says so, no buttons', async () => {
        routedFetch({ [VIEW]: ok(openView({ optedOut: 'all' })) });
        render(<ReturnReminderClient token={RR_TOKEN} />);
        expect(await screen.findByText('Напоминания выключены для всех заведений')).toBeTruthy();
        expect(screen.queryByTestId('return-reminder-stop-all')).toBeNull();
    });

    test('a failure says so and keeps the buttons; an expired link turns the page invalid', async () => {
        const { set } = routedFetch({ [VIEW]: ok(openView()), [OPT_OUT]: fail(500, 'internal') });
        render(<ReturnReminderClient token={RR_TOKEN} />);
        fireEvent.click(await screen.findByTestId('return-reminder-stop-all'));
        expect(await screen.findByText('Не удалось сохранить. Попробуйте ещё раз.')).toBeTruthy();
        set(OPT_OUT, ok({ state: 'invalid' }));
        fireEvent.click(screen.getByTestId('return-reminder-stop-all'));
        expect(await screen.findByText('Ссылка больше не действует')).toBeTruthy();
    });
});
