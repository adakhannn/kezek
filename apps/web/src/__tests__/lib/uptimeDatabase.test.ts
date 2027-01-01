/** @jest-environment node */
import { NextRequest } from 'next/server';

import { databaseAnswers } from '@/lib/uptimeDatabase';
import { middleware } from '@/middleware';

describe('the uptime check asks the database too (W-028)', () => {
    const before = process.env;
    beforeEach(() => { process.env = { ...before, NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon' }; });
    afterEach(() => { process.env = before; });
    const database = (...answers: (boolean | Error)[]) => {
        const mock = jest.fn(async () => {
            const next = answers.shift();
            if (next instanceof Error) throw next;
            return { ok: next } as Response;
        });
        global.fetch = mock as never;
        return mock;
    };

    test('one answer is enough, one lost answer is not a breakdown', async () => {
        const once = database(true);
        await expect(databaseAnswers()).resolves.toBe(true);
        expect(once).toHaveBeenCalledTimes(1);
        database(new Error('timeout'), true);
        await expect(databaseAnswers()).resolves.toBe(true);
        database(false, new Error('timeout'));
        await expect(databaseAnswers()).resolves.toBe(false);
    });

    test('the monitor gets 503 while the database is down and the page when it answers', async () => {
        const visit = () => middleware(new NextRequest('https://kelchi.kg/api/health', { headers: { 'user-agent': 'SentryUptimeBot/1.0' } }));
        database(false, false);
        const down = await visit();
        expect(down.status).toBe(503);
        expect(await down.json()).toEqual({ ok: false, error: 'database' });
        database(true);
        expect((await visit()).status).toBe(200);
    });
});
