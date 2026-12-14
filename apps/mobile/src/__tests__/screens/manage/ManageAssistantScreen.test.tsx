/**
 * «Помощник» in the app (docs/assistant/ASSISTANT.md), the website's /dashboard/assistant: quota line, suggestions, the
 * streamed answer with tool status lines, the booking draft card in every state, «Начать заново», the disclaimer, the
 * exhausted and unavailable states.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { clearChatHistories } from '../../../lib/assistant/chatHistory';
import type { AssistantSseEvent, DraftSummary } from '../../../lib/assistant/sse';
import { postSse, type SseRequest, type SseResult } from '../../../lib/assistant/streamSse';
import ManageAssistantScreen from '../../../screens/manage/assistant/ManageAssistantScreen';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/assistant/streamSse', () => ({ postSse: jest.fn() }));

const mockNavigate = jest.fn();
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));

jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const sse = postSse as jest.MockedFunction<typeof postSse>;

const QUOTA = { ok: true, enabled: true, used: 3, quota: 50, plan_code: null, resets_at: '2027-01-01T00:00:00+06:00', exhausted_reason: null };

const SUMMARY: DraftSummary = {
    client: { name: 'Айгуль Б.', new: false },
    services: [{ name: 'Стрижка', duration_min: 60 }],
    staff_name: 'Азамат',
    branch_name: 'Центр',
    multi_branch: false,
    start_at: '2030-12-19T08:00:00Z',
    end_at: '2030-12-19T09:00:00Z',
    tz: 'Asia/Bishkek',
    price_from: 800,
    price_to: 800,
    currency: 'som',
};
const draftFrame = (id: string, summary: DraftSummary = SUMMARY, expires = '2099-01-01T00:00:00Z'): AssistantSseEvent =>
    ({ event: 'draft', data: { draft_id: id, expires_at: expires, summary } });

type Draft = Record<string, unknown>;
let quota: Record<string, unknown> = QUOTA;
let draftAnswers: Record<string, Draft> = {};

function mockApi() {
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint === '/me/current-business') return { ok: true };
        if (endpoint === '/api/dashboard/assistant/quota') return quota;
        const answer = draftAnswers[endpoint];
        if (answer) return answer;
        return { ok: true };
    });
}

/** The next question is answered by these frames and then this result. */
function stream(frames: AssistantSseEvent[], result: SseResult = { kind: 'stream', finished: true }) {
    sse.mockImplementationOnce(async (request: SseRequest) => {
        frames.forEach((frame) => request.onFrame(frame));
        return result;
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ManageAssistantScreen />
    </QueryClientProvider>,
);

beforeEach(() => {
    jest.clearAllMocks();
    sse.mockReset();
    resetCurrentBusiness();
    clearChatHistories();
    quota = QUOTA;
    draftAnswers = {};
    mockApi();
});

describe('«Помощник»', () => {
    test('quota line, disclaimer and suggestions; a chip asks, tool lines show, the answer streams in with bold', async () => {
        let release: () => void = () => undefined;
        sse.mockImplementationOnce(async (request: SseRequest) => {
            request.onFrame({ event: 'tool', data: { name: 'get_report' } });
            await new Promise<void>((resolve) => { release = resolve; });
            request.onFrame({ event: 'tool_result', data: { name: 'get_report', ok: true } });
            request.onFrame({ event: 'delta', data: { text: 'В ноябре **42** записи.' } });
            request.onFrame({ event: 'done', data: { used: 4, quota: 50 } });
            return { kind: 'stream', finished: true };
        });
        renderScreen();

        expect(await screen.findByText('Осталось 47 из 50 в этом месяце', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('assistant-disclaimer').props.children).toMatch(/^Вопросы обрабатывает ИИ-модель компании Anthropic\..*«Записать» на карточке\.$/);
        expect(screen.getByText('Можно спросить')).toBeTruthy();
        fireEvent.press(screen.getByText('Как прошёл прошлый месяц по сравнению с позапрошлым?'));

        expect(await screen.findByText('Смотрю отчёт…')).toBeTruthy();
        const request = sse.mock.calls[0][0];
        expect(request.path).toBe('/api/dashboard/assistant/chat');
        expect(request.body).toEqual({ messages: [{ role: 'user', content: 'Как прошёл прошлый месяц по сравнению с позапрошлым?' }], locale: 'ru' });
        // The business is made current before the question, as every cabinet call.
        expect(api).toHaveBeenCalledWith('/me/current-business', expect.objectContaining({ method: 'POST', body: JSON.stringify({ bizId: 'biz-1' }) }));

        await act(async () => { release(); });
        expect(await screen.findByText('42')).toBeTruthy();
        expect(screen.queryByTestId('assistant-status')).toBeNull();
        expect(screen.getByText('Осталось 46 из 50 в этом месяце')).toBeTruthy();
        expect(screen.queryByText('Можно спросить')).toBeNull();

        // «Начать заново» clears the conversation and the suggestions are back.
        fireEvent.press(screen.getByText('Начать заново'));
        expect(screen.getByText('Можно спросить')).toBeTruthy();
    });

    test('the history goes with the next question (text only) and survives leaving the screen', async () => {
        stream([{ event: 'delta', data: { text: 'Первый ответ' } }, draftFrame('d-1'), { event: 'done', data: { used: 4, quota: 50 } }]);
        const first = renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Первый вопрос');
        fireEvent.press(screen.getByTestId('assistant-send'));
        expect(await screen.findByText('Первый ответ')).toBeTruthy();
        first.unmount();

        stream([{ event: 'delta', data: { text: 'Второй ответ' } }, { event: 'done', data: { used: 5, quota: 50 } }]);
        renderScreen();
        expect(await screen.findByText('Первый ответ', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('assistant-draft-summary')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('assistant-input'), 'Второй вопрос');
        fireEvent.press(screen.getByTestId('assistant-send'));
        expect(await screen.findByText('Второй ответ')).toBeTruthy();
        expect(sse.mock.calls[1][0].body).toEqual({
            messages: [
                { role: 'user', content: 'Первый вопрос' },
                { role: 'assistant', content: 'Первый ответ' },
                { role: 'user', content: 'Второй вопрос' },
            ],
            locale: 'ru',
        });
    });

    test('a new client\'s draft: name and phone are checked, «Записать» books, «Записано» opens the booking', async () => {
        stream([
            { event: 'tool', data: { name: 'propose_booking' } },
            draftFrame('d-new', { ...SUMMARY, client: { name: 'Нурлан', new: true, full_name: 'Нурлан' } }),
            { event: 'delta', data: { text: 'Подготовил черновик.' } },
            { event: 'done', data: { used: 4, quota: 50 } },
        ]);
        draftAnswers['/api/dashboard/assistant/drafts/d-new/confirm'] = { ok: true, booking_id: 'bk-9' };
        renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Запиши Нурлана');
        fireEvent.press(screen.getByTestId('assistant-send'));

        expect(await screen.findByText('Нурлан · Стрижка · Азамат · чт, 19 дек., 14:00–15:00 · 800 сом')).toBeTruthy();
        expect(screen.getByText('Запись появится только после нажатия «Записать».')).toBeTruthy();
        expect(screen.getByTestId('assistant-draft-name').props.value).toBe('Нурлан');
        // No phone yet: «Записать» is off.
        expect(screen.getByTestId('assistant-draft-confirm').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
        fireEvent.changeText(screen.getByTestId('assistant-draft-phone'), '12345');
        fireEvent.press(screen.getByTestId('assistant-draft-confirm'));
        expect(screen.getByText('Введите телефон в формате +996555123456.')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith(expect.stringContaining('/confirm'), expect.anything());

        fireEvent.changeText(screen.getByTestId('assistant-draft-phone'), '0555 123 456');
        fireEvent.press(screen.getByTestId('assistant-draft-confirm'));
        expect(await screen.findByText('Записано')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/assistant/drafts/d-new/confirm', {
            method: 'POST', body: JSON.stringify({ client_phone: '0555 123 456', client_name: 'Нурлан' }),
        });
        // The phone went to the confirm route only, never into the chat.
        expect(JSON.stringify(sse.mock.calls)).not.toContain('0555');
        fireEvent.press(screen.getByText('Открыть запись'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', bookingId: 'bk-9' });
    });

    test('slot taken offers another time in the field; cancel shows «Отменено» only on the server\'s answer', async () => {
        stream([draftFrame('d-1'), draftFrame('d-2', { ...SUMMARY, start_at: '2030-12-19T10:00:00Z', end_at: '2030-12-19T11:00:00Z' }), { event: 'done', data: { used: 4, quota: 50 } }]);
        draftAnswers['/api/dashboard/assistant/drafts/d-1/confirm'] = { ok: false, error: 'assistant_slot_taken', message: 'Время заняли' };
        draftAnswers['/api/dashboard/assistant/drafts/d-2/cancel'] = { ok: true, status: 'cancelled' };
        renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Запиши Айгуль');
        fireEvent.press(screen.getByTestId('assistant-send'));

        const confirms = await screen.findAllByTestId('assistant-draft-confirm');
        fireEvent.press(confirms[0]);
        expect(await screen.findByText('Это время уже заняли.')).toBeTruthy();
        fireEvent.press(screen.getByText('Спросить другое время'));
        expect(screen.getByTestId('assistant-input').props.value)
            .toBe('Это время уже заняли. Подбери другое время для этой записи: Айгуль Б. · Стрижка · Азамат · чт, 19 дек., 14:00–15:00 · 800 сом');

        fireEvent.press(screen.getByTestId('assistant-draft-cancel'));
        expect(await screen.findByText('Черновик отменён. Напишите, что изменить.')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/assistant/drafts/d-2/cancel', { method: 'POST', body: '{}' });
    });

    test('a failed cancel keeps the card with an error line; an expired draft says so', async () => {
        stream([draftFrame('d-1'), draftFrame('d-old', SUMMARY, '2020-01-01T00:00:00Z'), { event: 'done', data: { used: 4, quota: 50 } }]);
        draftAnswers['/api/dashboard/assistant/drafts/d-1/cancel'] = { ok: false, error: 'assistant_draft_busy', message: 'Черновик сейчас записывается' };
        renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Запиши');
        fireEvent.press(screen.getByTestId('assistant-send'));

        expect(await screen.findByText('Черновик устарел — прошло больше 30 минут. Попросите подготовить запись заново.')).toBeTruthy();
        fireEvent.press(screen.getByTestId('assistant-draft-cancel'));
        expect(await screen.findByText('Черновик сейчас записывается')).toBeTruthy();
        expect(screen.getByTestId('assistant-draft-confirm')).toBeTruthy();
    });

    test('«Записываю…» while confirming, then the server\'s outcome: expired; a cancel of a booked draft shows «Записано»', async () => {
        stream([draftFrame('d-1'), draftFrame('d-2'), { event: 'done', data: { used: 4, quota: 50 } }]);
        let answerConfirm: (value: Draft) => void = () => undefined;
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/assistant/quota') return quota;
            if (endpoint === '/api/dashboard/assistant/drafts/d-1/confirm') return new Promise<Draft>((resolve) => { answerConfirm = resolve; });
            if (endpoint === '/api/dashboard/assistant/drafts/d-2/cancel') return { ok: false, error: 'assistant_draft_confirmed', details: { booking_id: 'bk-2' } };
            return { ok: true };
        });
        renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Запиши');
        fireEvent.press(screen.getByTestId('assistant-send'));

        fireEvent.press((await screen.findAllByTestId('assistant-draft-confirm'))[0]);
        expect(await screen.findByText('Записываю…')).toBeTruthy();
        await act(async () => { answerConfirm({ ok: false, error: 'assistant_draft_expired' }); });
        expect(await screen.findByText('Черновик устарел — прошло больше 30 минут. Попросите подготовить запись заново.')).toBeTruthy();

        fireEvent.press(screen.getByTestId('assistant-draft-cancel'));
        expect(await screen.findByText('Записано')).toBeTruthy();
        fireEvent.press(screen.getByText('Открыть запись'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', expect.objectContaining({ bookingId: 'bk-2' }));
    });

    test('a cut stream keeps the partial answer; an empty failure offers «Повторить» with the same question', async () => {
        stream([{ event: 'delta', data: { text: 'Начало ответа' } }], { kind: 'stream', finished: false });
        renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Вопрос');
        fireEvent.press(screen.getByTestId('assistant-send'));
        expect(await screen.findByText('Ответ прервался. Попробуйте спросить ещё раз.')).toBeTruthy();
        expect(screen.getByText('Начало ответа')).toBeTruthy();
        expect(screen.queryByTestId('assistant-retry')).toBeNull();

        stream([], { kind: 'network' });
        fireEvent.changeText(screen.getByTestId('assistant-input'), 'Ещё вопрос');
        fireEvent.press(screen.getByTestId('assistant-send'));
        expect(await screen.findByText('Помощник не смог ответить. Попробуйте ещё раз.')).toBeTruthy();
        stream([{ event: 'delta', data: { text: 'Теперь ответил' } }, { event: 'done', data: { used: 5, quota: 50 } }]);
        fireEvent.press(screen.getByTestId('assistant-retry'));
        expect(await screen.findByText('Теперь ответил')).toBeTruthy();
        expect(sse.mock.calls[2][0].body).toEqual(expect.objectContaining({
            messages: [
                { role: 'user', content: 'Вопрос' },
                { role: 'assistant', content: 'Начало ответа' },
                { role: 'user', content: 'Ещё вопрос' },
            ],
        }));
    });

    test('out of questions: the card with the renewal date and the plan, the way to «Тариф», no field', async () => {
        stream([], { kind: 'http', status: 429, body: { error: 'assistant_quota_exhausted', details: { reason: 'quota', used: 50, quota: 50, required_plan: 'studio' } } });
        renderScreen();
        fireEvent.changeText(await screen.findByTestId('assistant-input', undefined, { timeout: 5000 }), 'Вопрос');
        fireEvent.press(screen.getByTestId('assistant-send'));

        expect(await screen.findByText('Вопросы на этот месяц закончились')).toBeTruthy();
        expect(screen.getByText('Использовано 50 из 50. Лимит обновится 1 января. На тарифе «Студия» вопросов больше.')).toBeTruthy();
        expect(screen.queryByTestId('assistant-input')).toBeNull();
        fireEvent.press(screen.getByText('Тариф и оплата'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBilling', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('the cost cap from the quota itself; «Помощник пока недоступен» when it is off', async () => {
        quota = { ...QUOTA, used: 10, exhausted_reason: 'cost_cap' };
        const first = renderScreen();
        expect(await screen.findByText('Лимит помощника на этот месяц исчерпан. Он обновится 1 января.', undefined, { timeout: 5000 })).toBeTruthy();
        first.unmount();

        quota = { ...QUOTA, enabled: false };
        renderScreen();
        expect(await screen.findByText('Помощник пока недоступен.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('assistant-input')).toBeNull();
    });

    test('a failed quota read is an error with retry', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/assistant/quota') throw Object.assign(new Error('boom'), { status: 500 });
            return { ok: true };
        });
        renderScreen();
        expect(await screen.findByText('Не получилось', undefined, { timeout: 5000 })).toBeTruthy();
        mockApi();
        fireEvent.press(screen.getByText('Повторить'));
        await waitFor(() => expect(screen.getByText('Осталось 47 из 50 в этом месяце')).toBeTruthy());
    });
});
