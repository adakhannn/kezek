/** @jest-environment jsdom */
import { existsSync } from 'node:fs';
import path from 'node:path';

import { render, screen, within } from '@testing-library/react';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import ForBusinessPage, { generateMetadata } from '@/app/business/page';
import { readPublicPlanCatalog } from '@/lib/billing/publicCatalog';

/*
 * «Для бизнеса» (/business), where every public «Подключить бизнес» leads: what a business gets, how it looks, how to
 * start and whom to ask. The price follows the launch of the tariffs, and nothing is promised that does not work yet.
 */

let mockLocale: 'ru' | 'ky' | 'en' = 'ru';
jest.mock('@/lib/billing/publicCatalog', () => ({ readPublicPlanCatalog: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => {
    const translate = (locale: string) => {
        const dictionary = jest.requireActual(`@/app/_components/i18n/dictionaries/${locale}`)[locale];
        return (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
    };
    return { getServerLocale: async () => mockLocale, getT: (locale?: string) => (locale ? translate(locale) : Promise.resolve(translate(mockLocale))) };
});

const readCatalog = readPublicPlanCatalog as jest.Mock;
const dictionaries = { ru, ky, en } as Record<string, Record<string, string>>;

beforeEach(() => { mockLocale = 'ru'; readCatalog.mockResolvedValue({ launched: false, trialDays: 14 }); });

it.each(['ru', 'ky', 'en'] as const)('shows the whole page in %s, with no bare key', async (locale) => {
    mockLocale = locale;
    const { container } = render(await ForBusinessPage());
    const t = dictionaries[locale];
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t['forBusiness.title']);
    expect(container.textContent).not.toMatch(/forBusiness\.|\{\w+\}/);
    // Both buttons lead to the application, and somebody answers in WhatsApp with the question already started.
    const apply = screen.getAllByRole('link', { name: t['forBusiness.apply'] });
    expect(apply.map((link) => link.getAttribute('href'))).toEqual(['/business/apply', '/business/apply']);
    const ask = new URL(screen.getAllByRole('link', { name: t['forBusiness.ask'] })[0].getAttribute('href')!);
    expect(ask.hostname).toBe('wa.me');
    expect(ask.searchParams.get('text')).toBe(t['forBusiness.askText']);
    expect((await generateMetadata()).title).toBe(t['forBusiness.meta.title']);
});

it('says the price of today: free for everyone before the launch, the free plan and the trial after it', async () => {
    const { unmount } = render(await ForBusinessPage());
    const price = () => within(screen.getByTestId('for-business-price'));
    expect(price().getByText(/Сейчас бесплатно для всех/)).toBeTruthy();
    expect(price().getByRole('link', { name: 'Тарифы' }).getAttribute('href')).toBe('/pricing');
    expect(screen.getByText(ru['forBusiness.faq.priceFree'])).toBeTruthy();
    unmount();

    readCatalog.mockResolvedValue({ launched: true, trialDays: 14 });
    const launched = render(await ForBusinessPage());
    expect(price().getByText(/Новый бизнес 14 дней пробует «Команду» бесплатно/)).toBeTruthy();
    expect(screen.queryByText(/Сейчас бесплатно для всех/)).toBeNull();
    expect(screen.getByText(ru['forBusiness.faq.pricePlans'])).toBeTruthy();
    launched.unmount();

    // The catalogue could not be read: no guess, only the link to the plans.
    readCatalog.mockResolvedValue(null);
    render(await ForBusinessPage());
    expect(screen.getByTestId('for-business-price').textContent?.trim()).toBe('Тарифы');
    expect(screen.queryByText(ru['forBusiness.faq.priceQ'])).toBeNull();
});

it.each(['ru', 'ky', 'en'] as const)('every picture is in the repository in %s, has a description and keeps its place while it loads', async (locale) => {
    mockLocale = locale;
    const { container } = render(await ForBusinessPage());
    const images = [...container.querySelectorAll('img')];
    expect(images.map((image) => image.getAttribute('src'))).toEqual(['time', 'day', 'client', 'shift'].map((name) => `/for-business/${locale}/${name}.webp`));
    for (const image of images) {
        expect(existsSync(path.join(process.cwd(), 'public', image.getAttribute('src')!))).toBe(true);
        expect(image.getAttribute('alt')!.length).toBeGreaterThan(10);
        expect(Number(image.getAttribute('width')) * Number(image.getAttribute('height'))).toBeGreaterThan(0);
    }
    // Only the first one is wanted at once.
    expect(images.map((image) => image.getAttribute('loading'))).toEqual(['eager', 'lazy', 'lazy', 'lazy']);
});

it.each(['ru', 'ky', 'en'])('promises only what works (audit U12, U13): no e-mail, SMS, push or WhatsApp reminders in %s', (locale) => {
    const promises = Object.entries(dictionaries[locale]).filter(([key]) => /^forBusiness\.(?:title|lead|benefits|faq|meta)/.test(key)).map(([, text]) => text).join(' ');
    expect(promises).not.toMatch(/e-?mail|почт|письм|SMS|СМС|push|пуш|WhatsApp/i);
});
