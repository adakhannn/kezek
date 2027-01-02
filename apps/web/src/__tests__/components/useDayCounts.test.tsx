/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

import { useDayCounts } from '@/app/b/[slug]/hooks/useDayCounts';

/** The real hook: the ribbon picks its day on the first settled answer, so that answer must be the one of the question asked. */
const question = (staffId: string, days = 14) => ({ branchId: 'branch', serviceIds: ['cut'], staffId, from: '2027-01-04', days });
const original = global.fetch;
afterEach(() => { global.fetch = original; });

const setUp = () => {
    global.fetch = jest.fn(async (url: string) => {
        const params = new URL(url, 'http://localhost').searchParams;
        if (params.get('from') !== '2027-01-04') return { ok: false, status: 503 };
        const open = params.get('staff') === 'a';
        return { ok: true, json: async () => ({ ok: true, data: { days: [{ day: '2027-01-04', state: open ? 'open' : 'full', count: open ? 5 : 0, window: null }] } }) };
    }) as unknown as typeof fetch;
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const settled: string[] = [];
    const hook = renderHook(({ input }: { input: ReturnType<typeof question> | null }) => {
        const answer = useDayCounts(input);
        if (!answer.loading && answer.counts) settled.push(`${input?.staffId}:${answer.counts.get('2027-01-04')?.state}`);
        return answer;
    }, { wrapper, initialProps: { input: null as ReturnType<typeof question> | null } });
    return { ...hook, settled };
};

test('another master: no settled frame carries the days of the former one', async () => {
    const { rerender, result, settled } = setUp();
    rerender({ input: question('a') });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ input: question('b') });
    await waitFor(() => expect(settled.at(-1)).toBe('b:full'));
    // Back to one that is in the cache: settled at once, and right.
    rerender({ input: question('a') });
    expect([...new Set(settled)]).toEqual(['a:open', 'b:full']);
});

test('later weeks that could not be read leave the first ones standing', async () => {
    const { rerender, result } = setUp();
    rerender({ input: question('a') });
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ input: question('a', 28) });
    expect(result.current.counts?.size).toBe(1);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ failed: false });
    expect(result.current.counts?.has('2027-01-20')).toBe(false);
});
