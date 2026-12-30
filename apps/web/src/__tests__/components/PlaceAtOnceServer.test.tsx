/** @jest-environment node */
/** W-009: the server sends the place as it was last known, and the present prices into the same open page, before any script of the page works. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';

import { PlaceAtOnce, type PresentPlace } from '@/app/b/[slug]/PlaceAtOnce';
import type { PublicBusinessPageData } from '@/lib/publicBusinessPageData';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: words } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => words[key] ?? fallback ?? key }) };
});
jest.mock('@/lib/supabaseClient', () => ({ supabase: { from: jest.fn() } }));
jest.mock('next/navigation', () => ({ ...jest.requireActual('next/navigation'), useRouter: () => ({}) }));

const place = (price: number) => ({
    biz: { id: 'biz-1', slug: 'salon', name: 'Салон', tz: 'Asia/Bishkek', address: '', phones: [], review_avg: null, review_count: 0, cover_url: null },
    branches: [{ id: 'branch-1', name: 'Центр', address: '', review_avg: null, review_count: 0 }],
    services: [{ id: 'cut', branch_id: 'branch-1', name_ru: 'Стрижка', duration_min: 30, price_from: price, price_to: price, specialty: 'hair' }],
    staff: [{ id: 'aigul', branch_id: 'branch-1', full_name: 'Айгуль', review_avg: null, review_count: 0, service_ids: ['cut'] }],
    promotions: [],
    bookable: true,
}) as never as PublicBusinessPageData;

test('the first part has the names and no price of last time, the second brings the present ones', async () => {
    let come!: (page: PresentPlace) => void;
    const present = new Promise<PresentPlace>((resolve) => { come = resolve; });
    let sent = '';
    const out = new PassThrough();
    out.on('data', (part) => { sent += part; });
    const over = new Promise((resolve) => { out.on('end', resolve); });
    await new Promise<void>((resolve, reject) => {
        const { pipe } = renderToPipeableStream(
            <QueryClientProvider client={new QueryClient()}><PlaceAtOnce present={present} last={place(700)} /></QueryClientProvider>,
            { onShellReady: () => { pipe(out); resolve(); }, onShellError: reject },
        );
    });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(sent).toContain('Стрижка');
    expect(sent).toContain('Айгуль');
    expect(sent).toContain('kz-skeleton');
    expect(sent).not.toContain('сом');

    const first = sent.length;
    come({ data: place(800), hours: {}, closures: {} });
    await over;
    expect(sent.slice(first)).toContain('800 сом');
    expect(sent).not.toContain('700');
});
