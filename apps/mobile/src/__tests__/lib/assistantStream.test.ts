/**
 * The AI chats' plumbing (docs/assistant/ASSISTANT.md): the SSE frame parser (the website's), the XHR streaming client
 * that React Native needs instead of a streaming fetch body, the in-memory conversation store and the draft formats.
 */
import { createTranslate } from '../../i18n';
import {
    assistantHistoryKey,
    chatHistoryGeneration,
    clearChatHistories,
    clientChatHistoryKey,
    purgeOtherClientChatHistory,
    readChatHistory,
    writeChatHistory,
} from '../../lib/assistant/chatHistory';
import { draftNameOk, draftPhoneOk, formatClientDraft, formatDayMonth, formatDraftSummary } from '../../lib/assistant/draftFormat';
import { parseSseFrames, type AssistantSseEvent, type DraftSummary } from '../../lib/assistant/sse';
import { postSse } from '../../lib/assistant/streamSse';
import { supabase } from '../../lib/supabase';

/** A scripted XMLHttpRequest: the test feeds the response in chunks, as React Native's incremental text events do. */
class FakeXhr {
    static last: FakeXhr | null = null;
    readyState = 0;
    status = 0;
    responseText = '';
    headers: Record<string, string> = {};
    responseHeaders: Record<string, string> = {};
    method = '';
    url = '';
    body: string | null = null;
    aborted = false;
    onprogress: (() => void) | null = null;
    onreadystatechange: (() => void) | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    constructor() { FakeXhr.last = this; }
    open(method: string, url: string) { this.method = method; this.url = url; this.readyState = 1; }
    setRequestHeader(name: string, value: string) { this.headers[name] = value; }
    getResponseHeader(name: string) { return this.responseHeaders[name.toLowerCase()] ?? null; }
    send(body: string) { this.body = body; }
    abort() { this.aborted = true; this.onabort?.(); }
    respond(status: number, contentType: string) {
        this.status = status;
        this.responseHeaders['content-type'] = contentType;
        this.readyState = 2;
        this.onreadystatechange?.();
    }
    chunk(text: string) {
        this.readyState = 3;
        this.responseText += text;
        this.onreadystatechange?.();
        this.onprogress?.();
    }
    finish() { this.readyState = 4; this.onreadystatechange?.(); this.onload?.(); }
    fail() { this.readyState = 4; this.onerror?.(); }
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const realXhr = global.XMLHttpRequest;

beforeEach(() => {
    FakeXhr.last = null;
    (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { access_token: 'token-1' } }, error: null });
});
afterEach(() => {
    (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = realXhr;
});

const started = async () => {
    for (let i = 0; i < 10 && !FakeXhr.last?.body; i++) await Promise.resolve();
    return FakeXhr.last as FakeXhr;
};

describe('parseSseFrames', () => {
    test('complete frames are parsed, the unfinished rest is kept, a broken frame is skipped', () => {
        const buffer = `${frame('delta', { text: 'При' })}event: tool\r\ndata: {"name":"get_report"}\r\n\r\nevent: delta\ndata: {broken\n\nevent: done\ndata: {"us`;
        const parsed = parseSseFrames(buffer);
        expect(parsed.frames).toEqual([
            { event: 'delta', data: { text: 'При' } },
            { event: 'tool', data: { name: 'get_report' } },
        ]);
        expect(parsed.rest).toBe('event: done\ndata: {"us');
    });
});

describe('postSse (XMLHttpRequest streaming)', () => {
    test('frames arrive as the text grows, split anywhere; Bearer, locale and the JSON body are sent', async () => {
        const frames: AssistantSseEvent[] = [];
        const pending = postSse({ path: '/api/dashboard/assistant/chat', body: { messages: [{ role: 'user', content: 'Привет' }] }, onFrame: (f) => frames.push(f) });
        const xhr = await started();
        expect(xhr.method).toBe('POST');
        expect(xhr.url).toMatch(/\/api\/dashboard\/assistant\/chat$/);
        expect(xhr.headers.Authorization).toBe('Bearer token-1');
        expect(xhr.headers['X-Kezek-Locale']).toBe('ru');
        expect(xhr.headers.Accept).toBe('text/event-stream');
        expect(JSON.parse(xhr.body as string)).toEqual({ messages: [{ role: 'user', content: 'Привет' }] });

        xhr.respond(200, 'text/event-stream; charset=utf-8');
        const stream = frame('tool', { name: 'get_report' }) + frame('delta', { text: 'Записей: **12**' }) + frame('done', { used: 3, quota: 50 });
        xhr.chunk(stream.slice(0, 17));
        expect(frames).toEqual([]);
        xhr.chunk(stream.slice(17, 60));
        expect(frames.map((f) => f.event)).toEqual(['tool']);
        xhr.chunk(stream.slice(60));
        xhr.finish();
        await expect(pending).resolves.toEqual({ kind: 'stream', finished: true });
        expect(frames.map((f) => f.event)).toEqual(['tool', 'delta', 'done']);
        expect(frames[1]).toEqual({ event: 'delta', data: { text: 'Записей: **12**' } });
    });

    test('a stream that ends without done or error is not finished (interrupted)', async () => {
        const pending = postSse({ path: '/x', body: {}, onFrame: () => undefined });
        const xhr = await started();
        xhr.respond(200, 'text/event-stream');
        xhr.chunk(frame('delta', { text: 'Нача' }));
        xhr.fail();
        await expect(pending).resolves.toEqual({ kind: 'stream', finished: false });
    });

    test('a JSON error answer is returned with its status and body, never parsed as frames', async () => {
        const onFrame = jest.fn();
        const pending = postSse({ path: '/x', body: {}, onFrame });
        const xhr = await started();
        xhr.respond(429, 'application/json');
        xhr.chunk(JSON.stringify({ error: 'assistant_quota_exhausted', details: { reason: 'quota', used: 50, quota: 50 } }));
        xhr.finish();
        await expect(pending).resolves.toEqual({
            kind: 'http', status: 429, body: { error: 'assistant_quota_exhausted', details: { reason: 'quota', used: 50, quota: 50 } },
        });
        expect(onFrame).not.toHaveBeenCalled();
    });

    test('no answer is a network failure; the caller\'s signal aborts the request', async () => {
        const first = postSse({ path: '/x', body: {}, onFrame: () => undefined });
        (await started()).fail();
        await expect(first).resolves.toEqual({ kind: 'network' });

        FakeXhr.last = null;
        const controller = new AbortController();
        const second = postSse({ path: '/x', body: {}, onFrame: () => undefined, signal: controller.signal });
        const xhr = await started();
        controller.abort();
        await expect(second).resolves.toEqual({ kind: 'aborted' });
        expect(xhr.aborted).toBe(true);
    });

    test('no frame reaches the caller after an abort, even if text keeps arriving', async () => {
        const frames: AssistantSseEvent[] = [];
        const controller = new AbortController();
        const pending = postSse({ path: '/x', body: {}, onFrame: (f) => frames.push(f), signal: controller.signal });
        const xhr = await started();
        xhr.respond(200, 'text/event-stream');
        xhr.chunk(frame('delta', { text: 'Один' }));
        controller.abort();
        xhr.chunk(frame('delta', { text: 'Два' }) + frame('done', {}));
        xhr.finish();
        await expect(pending).resolves.toEqual({ kind: 'aborted' });
        expect(frames).toEqual([{ event: 'delta', data: { text: 'Один' } }]);
    });

    test('idle watchdog: no byte for idleMs aborts as an unfinished stream; every chunk restarts it', async () => {
        jest.useFakeTimers();
        try {
            const frames: AssistantSseEvent[] = [];
            const pending = postSse({ path: '/x', body: {}, onFrame: (f) => frames.push(f), idleMs: 1000 });
            const xhr = await started();
            xhr.respond(200, 'text/event-stream');
            jest.advanceTimersByTime(800);
            xhr.chunk(frame('delta', { text: 'Начало' }));
            jest.advanceTimersByTime(800);
            expect(xhr.aborted).toBe(false);
            jest.advanceTimersByTime(300);
            expect(xhr.aborted).toBe(true);
            await expect(pending).resolves.toEqual({ kind: 'stream', finished: false });
            xhr.chunk(frame('delta', { text: 'поздно' }));
            expect(frames).toEqual([{ event: 'delta', data: { text: 'Начало' } }]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('the watchdog is 90 s by default and is cleared when the answer ends', async () => {
        jest.useFakeTimers();
        try {
            const pending = postSse({ path: '/x', body: {}, onFrame: () => undefined });
            const xhr = await started();
            jest.advanceTimersByTime(89_000);
            expect(xhr.aborted).toBe(false);
            xhr.respond(200, 'text/event-stream');
            xhr.chunk(frame('done', {}));
            xhr.finish();
            await expect(pending).resolves.toEqual({ kind: 'stream', finished: true });
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('chat history (in memory, keyed as the website)', () => {
    beforeEach(() => clearChatHistories());

    test('keys, the 40-message cap, other viewers purged, sign-out clears', () => {
        const gen = chatHistoryGeneration();
        expect(assistantHistoryKey('user-1', 'biz-1')).toBe('kezek_assistant_chat:user-1:biz-1');
        expect(assistantHistoryKey('user-2', 'biz-1')).not.toBe(assistantHistoryKey('user-1', 'biz-1'));
        expect(clientChatHistoryKey('abc123', 'salon')).toBe('kezek.clientChat.abc123.salon');
        writeChatHistory('kezek_assistant_chat:biz-1', Array.from({ length: 45 }, (_, i) => ({ i })), gen);
        expect(readChatHistory<{ i: number }>('kezek_assistant_chat:biz-1')).toHaveLength(40);
        writeChatHistory(clientChatHistoryKey('aaaa1111', 'salon'), [{ role: 'user' }], gen);
        writeChatHistory(clientChatHistoryKey('bbbb2222', 'salon'), [{ role: 'user' }], gen);
        purgeOtherClientChatHistory('aaaa1111');
        expect(readChatHistory(clientChatHistoryKey('aaaa1111', 'salon'))).toHaveLength(1);
        expect(readChatHistory(clientChatHistoryKey('bbbb2222', 'salon'))).toEqual([]);
        // The owner's conversation is not the client chat's to purge.
        expect(readChatHistory('kezek_assistant_chat:biz-1')).toHaveLength(40);
        purgeOtherClientChatHistory(null);
        expect(readChatHistory(clientChatHistoryKey('aaaa1111', 'salon'))).toEqual([]);
        clearChatHistories();
        expect(readChatHistory('kezek_assistant_chat:biz-1')).toEqual([]);
    });

    test('a write from before a clear (an answer still streaming at sign-out) is ignored', () => {
        const before = chatHistoryGeneration();
        writeChatHistory('kezek_assistant_chat:u:b', [{ role: 'user' }], before);
        clearChatHistories();
        writeChatHistory('kezek_assistant_chat:u:b', [{ role: 'user' }, { role: 'assistant' }], before);
        expect(readChatHistory('kezek_assistant_chat:u:b')).toEqual([]);
        writeChatHistory('kezek_assistant_chat:u:b', [{ role: 'user' }], chatHistoryGeneration());
        expect(readChatHistory('kezek_assistant_chat:u:b')).toHaveLength(1);
    });
});

describe('draft formats', () => {
    const summary: DraftSummary = {
        client: { name: 'Айгуль Б.', new: false },
        services: [{ name: 'Стрижка', duration_min: 60 }],
        staff_name: 'Азамат',
        branch_name: 'Центр',
        multi_branch: false,
        start_at: '2026-12-17T08:00:00Z',
        end_at: '2026-12-17T09:00:00Z',
        tz: 'Asia/Bishkek',
        price_from: 800,
        price_to: 800,
        currency: 'som',
    };

    test('owner and client lines in the business time zone, in three languages', () => {
        const ru = createTranslate('ru');
        expect(formatDraftSummary(summary, 'ru', ru)).toBe('Айгуль Б. · Стрижка · Азамат · чт, 17 дек., 14:00–15:00 · 800 сом');
        expect(formatClientDraft({ ...summary, multi_branch: true, price_to: 1000 }, 'ru', ru)).toBe('Стрижка · Азамат · Центр · чт, 17 дек., 14:00–15:00 · 800–1000 сом');
        expect(formatDraftSummary(summary, 'en', createTranslate('en'))).toBe('Айгуль Б. · Стрижка · Азамат · Thu, Dec 17, 14:00–15:00 · 800 som');
        expect(formatDraftSummary({ ...summary, client: { name: null, new: true, full_name: 'Нурлан' } }, 'ru', ru)).toMatch(/^Новый клиент · /);
        expect(formatClientDraft(summary, 'ky', createTranslate('ky'))).toContain('14:00–15:00');
        expect(formatDayMonth('2027-01-01T00:00:00+06:00', 'ru', 'Asia/Bishkek')).toBe('1 января');
        expect(formatDayMonth('2027-01-01T00:00:00+06:00', 'en', 'Asia/Bishkek')).toBe('January 1');
        expect(formatDayMonth(null, 'ru')).toBe('');
    });

    test('a new client\'s name and phone follow the server rules', () => {
        expect(draftNameOk('Айгуль Бекова')).toBe(true);
        expect(draftNameOk("O'Neil-Smith")).toBe(true);
        expect(draftNameOk('0555 123')).toBe(false);
        expect(draftNameOk('')).toBe(false);
        expect(draftPhoneOk('0555 123 456')).toBe(true);
        expect(draftPhoneOk('+996 (555) 12-34-56')).toBe(true);
        expect(draftPhoneOk('996555123456')).toBe(true);
        expect(draftPhoneOk('12345')).toBe(false);
    });
});
