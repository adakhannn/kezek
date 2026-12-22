/**
 * «Как прошёл визит?» of a review request (docs/REVIEW_REQUESTS.md): the anonymous view / submit / opt-out
 * routes with the token in the body, the states open / reviewed / invalid and the deep links.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { linking } from '../../navigation/linking';
import ReviewRequestScreen from '../../screens/reviewRequest/ReviewRequestScreen';
import { reviewRequestApi } from '../../screens/reviewRequest/reviewRequestApi';
import { createTestQueryClient } from '../testQueryClient';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_9';
const mockNavigate = jest.fn();
const mockParams: { token: string } = { token: TOKEN };

jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/pushNotifications', () => ({
    initialNotificationUrl: jest.fn(),
    subscribeToNotificationTaps: jest.fn(() => () => undefined),
}));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const OPEN = {
    state: 'open',
    bookingId: 'b-1',
    startAt: '2026-12-03T05:00:00Z',
    endAt: '2026-12-03T06:00:00Z',
    timezone: 'Asia/Bishkek',
    businessName: 'Low Fade',
    branchName: 'Центр',
    staffName: 'Айгуль',
    service: { name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut' },
};

type Answer = (endpoint: string, body: Record<string, unknown>) => unknown;

function mockRoutes(answer: Answer) {
    api.mockImplementation(async (endpoint: string, init?: RequestInit) => answer(endpoint, JSON.parse(String(init?.body ?? '{}'))) as never);
}

function renderScreen() {
    return render(
        <QueryClientProvider client={createTestQueryClient()}>
            <ReviewRequestScreen />
        </QueryClientProvider>,
    );
}

const bodiesOf = (endpoint: string) => api.mock.calls
    .filter(([path]) => path === endpoint)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

beforeEach(() => {
    jest.clearAllMocks();
    mockParams.token = TOKEN;
});

describe('the review request screen', () => {
    test('an open link: the visit, five stars, a comment; the review is sent with the token and thanked', async () => {
        mockRoutes((endpoint) => endpoint.endsWith('/view')
            ? { ok: true, data: OPEN }
            : { ok: true, data: { state: 'submitted' } });
        renderScreen();

        expect(await screen.findByText('Как прошёл визит?')).toBeTruthy();
        expect(screen.getByText('Low Fade · Центр')).toBeTruthy();
        expect(screen.getByText('Стрижка · мастер Айгуль')).toBeTruthy();
        expect(bodiesOf('/api/review-requests/view')).toEqual([{ token: TOKEN }]);

        // No rating yet: the screen asks for one and sends nothing.
        fireEvent.press(screen.getByTestId('review-submit'));
        expect(await screen.findByText('Выберите оценку от 1 до 5')).toBeTruthy();
        expect(bodiesOf('/api/review-requests/submit')).toEqual([]);

        expect(screen.getByLabelText('4 из 5')).toBeTruthy();
        fireEvent.press(screen.getByTestId('review-star-4'));
        fireEvent.changeText(screen.getByTestId('review-comment'), '  Всё понравилось  ');
        fireEvent.press(screen.getByTestId('review-submit'));

        expect(await screen.findByText('Спасибо за отзыв!')).toBeTruthy();
        expect(bodiesOf('/api/review-requests/submit')).toEqual([{ token: TOKEN, rating: 4, comment: 'Всё понравилось' }]);
        expect(screen.queryByTestId('review-submit')).toBeNull();
    });

    test('a visit already reviewed shows the thanks without the form', async () => {
        mockRoutes(() => ({ ok: true, data: { ...OPEN, state: 'reviewed' } }));
        renderScreen();
        expect(await screen.findByText('Отзыв об этом визите уже оставлен. Спасибо!')).toBeTruthy();
        expect(screen.queryByTestId('review-submit')).toBeNull();
    });

    test('an invalid link says so and leads home; a malformed token is never sent', async () => {
        mockParams.token = 'short';
        renderScreen();
        expect(await screen.findByText('Ссылка больше не действует')).toBeTruthy();
        expect(api).not.toHaveBeenCalled();
        fireEvent.press(screen.getByText('На главную'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
    });

    test('«Больше не присылать» opts out with the token', async () => {
        mockRoutes((endpoint) => endpoint.endsWith('/view')
            ? { ok: true, data: OPEN }
            : { ok: true, data: { state: 'opted_out' } });
        renderScreen();
        fireEvent.press(await screen.findByTestId('review-opt-out'));
        expect(await screen.findByText('Готово: просьбы об отзывах больше не придут.')).toBeTruthy();
        expect(bodiesOf('/api/review-requests/opt-out')).toEqual([{ token: TOKEN }]);
    });

    test('a failed read shows the error with a retry; a failed submit keeps the form', async () => {
        let fail = true;
        mockRoutes((endpoint) => {
            if (endpoint.endsWith('/view')) {
                if (fail) throw new Error('Network request failed');
                return { ok: true, data: OPEN };
            }
            throw new Error('Network request failed');
        });
        renderScreen();
        expect(await screen.findByTestId('review-request-error-retry')).toBeTruthy();
        fail = false;
        fireEvent.press(screen.getByTestId('review-request-error-retry'));
        fireEvent.press(await screen.findByTestId('review-star-5'));
        fireEvent.press(screen.getByTestId('review-submit'));
        expect(await screen.findByText('Не удалось отправить. Попробуйте ещё раз.')).toBeTruthy();
        expect(screen.getByTestId('review-submit')).toBeTruthy();
    });

    test('the API answers of an unknown shape count as an invalid link', async () => {
        api.mockResolvedValueOnce({ ok: true, data: { state: 'something-new' } } as never);
        await expect(reviewRequestApi.view(TOKEN)).resolves.toEqual({ state: 'invalid' });
        api.mockResolvedValueOnce({ ok: true, data: { state: 'invalid' } } as never);
        await expect(reviewRequestApi.submit(TOKEN, 5, '')).resolves.toBe('invalid');
        expect(JSON.parse(String((api.mock.calls[1][1] as RequestInit).body))).toEqual({ token: TOKEN, rating: 5, comment: null });
    });
});

describe('links to the review screen', () => {
    const screens = linking.config!.screens as Record<string, unknown>;

    test('https://kezek.vercel.app/r/<token> and kezek://review/<token> open it', () => {
        expect(screens.ReviewRequest).toEqual(expect.objectContaining({ path: 'r/:token', alias: ['review/:token'] }));
    });
});
