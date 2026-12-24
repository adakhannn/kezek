/** @jest-environment node */
import { createServerClient } from '@supabase/ssr';
import type { ReactElement } from 'react';

import BookingsPage from '@/app/cabinet/bookings/page';

jest.mock('@supabase/ssr', () => ({ createServerClient: jest.fn() }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ get: jest.fn() })) }));
jest.mock('@/app/cabinet/ClientCabinet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/bookings/BookingsPageClient', () => ({ __esModule: true, default: () => null }));

test('keeps future cancellations in own history without loosening client scope', async () => {
    const scopes: Array<{ eq: jest.Mock; in: jest.Mock; neq: jest.Mock; gte: jest.Mock; lt: jest.Mock; or: jest.Mock; order: jest.Mock }> = [];
    const from = jest.fn(() => {
        const query = { select: jest.fn(), eq: jest.fn(), in: jest.fn(), neq: jest.fn(), gte: jest.fn(), lt: jest.fn(), or: jest.fn(), order: jest.fn(async () => ({ data: [] })) };
        for (const method of [query.select, query.eq, query.in, query.neq, query.gte, query.lt, query.or]) method.mockReturnValue(query);
        scopes.push(query);
        return query;
    });
    jest.mocked(createServerClient).mockReturnValue({ auth: { getUser: jest.fn(async () => ({ data: { user: { id: 'own-client' } } })) }, from } as unknown as ReturnType<typeof createServerClient>);
    await BookingsPage();
    expect(scopes).toHaveLength(2);
    for (const query of scopes) expect(query.eq).toHaveBeenCalledWith('client_id', 'own-client');
    expect(scopes[0].in).toHaveBeenCalledWith('status', ['hold', 'confirmed']);
    expect(scopes[0].gte).toHaveBeenCalledWith('end_at', expect.any(String));
    expect(scopes[1].or).toHaveBeenCalledWith(expect.stringMatching(/^end_at\.lt\..+,status\.in\.\(paid,cancelled,no_show\)$/));
    expect(scopes[1].lt).not.toHaveBeenCalled();
    expect(scopes[1].order).toHaveBeenCalledWith('start_at', { ascending: false });
});

test('a held place in the live queue is left to its own card; a visit that is over stays in the history', async () => {
    const row = (id: string, status: string, source: string) => ({ id, status, source, start_at: '2026-11-18T05:00:00Z', end_at: '2026-11-18T06:00:00Z' });
    const answers = [[row('time', 'confirmed', 'web'), row('place', 'confirmed', 'walk_in')], [row('late', 'confirmed', 'walk_in'), row('gone', 'no_show', 'walk_in')]];
    const from = jest.fn(() => {
        const data = answers.shift();
        const query = { select: jest.fn(), eq: jest.fn(), in: jest.fn(), neq: jest.fn(), gte: jest.fn(), lt: jest.fn(), or: jest.fn(), order: jest.fn(async () => ({ data })) };
        for (const method of [query.select, query.eq, query.in, query.neq, query.gte, query.lt, query.or]) method.mockReturnValue(query);
        return query;
    });
    jest.mocked(createServerClient).mockReturnValue({ auth: { getUser: jest.fn(async () => ({ data: { user: { id: 'own-client' } } })) }, from } as unknown as ReturnType<typeof createServerClient>);
    const { props } = await BookingsPage() as ReactElement<{ upcoming: Array<{ id: string }>; past: Array<{ id: string }>; queued: boolean }>;
    expect(props.upcoming.map(({ id }) => id)).toEqual(['time']);
    expect(props.past.map(({ id }) => id)).toEqual(['gone']);
    expect(props.queued).toBe(true);
});
