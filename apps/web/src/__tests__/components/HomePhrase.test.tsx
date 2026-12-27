/** @jest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { jsonAnswer, mockRequests } from '@/__tests__/helpers/homePage';
import { PhrasePlate } from '@/app/_components/home/PhrasePlate';
import { ru } from '@/app/_components/i18n/dictionaries';
import { peekHomeChatHandoff } from '@/lib/assistant/homeChatHandoff';

// «Подобрать место по этой фразе?» (docs/assistant/ASSISTANT.md): the booking chat behind the search field of the home page.
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const onShowAll = jest.fn();
const PHRASE = 'стрижка завтра вечером';
beforeEach(() => {
    onShowAll.mockClear();
    window.sessionStorage.clear();
});
afterEach(() => jest.restoreAllMocks());

async function show(find: () => Response | Promise<Response>, state: () => Response = () => jsonAnswer(200, { ok: true, enabled: true })) {
    // The longer address first: both begin alike.
    const requests = mockRequests({ '/api/public/assistant/find': find, '/api/public/assistant': state });
    await act(async () => { render(<ol><PhrasePlate q={PHRASE} onShowAll={onShowAll} otherwise={<li>Никого нет</li>} /></ol>); });
    return requests;
}
const press = () => act(async () => { fireEvent.click(screen.getByTestId('home-phrase-find')); });

it('stays the ordinary message while the chat is off or its state is not known', async () => {
    await show(() => jsonAnswer(200, {}), () => jsonAnswer(200, { ok: true, enabled: false }));
    expect(screen.getByText('Никого нет')).toBeTruthy();
    expect(screen.queryByTestId('home-phrase')).toBeNull();
    document.body.innerHTML = '';
    await show(() => jsonAnswer(200, {}), () => { throw new Error('offline'); });
    expect(screen.getByText('Никого нет')).toBeTruthy();
});

it('sends nothing until it is asked; then shows the places and carries the words to the chosen one, not in its address', async () => {
    const requests = await show(() => jsonAnswer(200, { ok: true, businesses: [{ slug: 'barber', name: 'Барбер', address: 'Кыргызстан, Ош, улица Ленина, 205; Ош, улица Навои, 18' }] }));
    expect(screen.getByTestId('home-phrase').textContent).toContain(`«${PHRASE}»`);
    expect(screen.queryByText('Никого нет')).toBeNull();
    expect(requests).toHaveBeenCalledTimes(1);

    await press();
    expect(requests).toHaveBeenLastCalledWith('/api/public/assistant/find', expect.objectContaining({ method: 'POST', body: JSON.stringify({ text: PHRASE }) }));
    expect(screen.getByText(ru['clientChat.home.found'])).toBeTruthy();
    const found = screen.getByTestId('home-phrase-place');
    expect(found.getAttribute('href')).toBe('/b/barber');
    expect(found.textContent).toBe('Барберулица Ленина, 205; улица Навои, 18');
    fireEvent.click(found);
    expect(peekHomeChatHandoff('barber')).toBe(PHRASE);
    expect(peekHomeChatHandoff('other')).toBeNull();
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 31 * 60_000);
    expect(peekHomeChatHandoff('barber')).toBeNull();
});

it('says when nothing fits and shows the reason of a refusal; it can be asked again, or everybody shown', async () => {
    let reply = jsonAnswer(200, { ok: true, businesses: [] });
    await show(() => reply);
    await press();
    expect(screen.getByText(/ИИ не нашёл подходящего места/)).toBeTruthy();
    reply = jsonAnswer(429, { ok: false, message: 'Подождите' });
    await press();
    expect(screen.getByText('Подождите')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('home-phrase')).getByRole('button', { name: ru['home.none.showAll'] }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
});

it.each([['found', 'Вы там уже были:'], ['sign_in', /Войдите, и мы найдём/], ['none', /Прошлых записей/]] as const)(
    '«the same place as last time»: %s is said', async (previous, text) => {
        await show(() => jsonAnswer(200, { ok: true, businesses: [{ slug: 'barber', name: 'Барбер', address: 'Ош' }], previous }));
        await press();
        expect(screen.getByText(text)).toBeTruthy();
    },
);
