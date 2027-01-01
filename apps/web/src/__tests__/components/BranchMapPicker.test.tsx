/** @jest-environment jsdom */
import type { MapPlace } from '@shared-client/mapPlaces';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { BranchMapPicker } from '@/components/map/BranchMapPicker';

import { fakeMap } from '../helpers/fakeMap';

const drawn = fakeMap();
const mockLoad = jest.fn(async () => drawn.library as unknown);
jest.mock('@/lib/mapLibrary', () => ({ loadMapLibrary: () => mockLoad() }));
jest.mock('@/lib/log', () => ({ ...jest.requireActual('@/lib/log'), logWarn: jest.fn() }));

const place = (address: string, over: Partial<MapPlace> = {}): MapPlace => ({ address, name: null, lat: 40.54, lon: 72.8, exact: true, ...over });
const asked: URLSearchParams[] = [];
let answers: (MapPlace[] | 'down' | Promise<MapPlace[]>)[] = [];

/** The form around the map: one address field, one point. */
function Form({ typed = '', at = null, withoutAddress = false }: { typed?: string; at?: { lat: number; lon: number } | null; withoutAddress?: boolean }) {
    const [address, setAddress] = useState(typed);
    const [point, setPoint] = useState(at);
    const [searching, setSearching] = useState(false);
    return (
        <LanguageProvider>
            <input aria-label="Адрес" value={address} onChange={(event) => setAddress(event.target.value)} />
            <p data-testid="point">{point ? `${point.lat} ${point.lon}` : 'нет места'}</p>
            <BranchMapPicker lat={point?.lat ?? null} lon={point?.lon ?? null} address={address} onPoint={setPoint} onAddress={withoutAddress ? undefined : setAddress} onSearching={setSearching} />
            <button type="button" disabled={searching}>Сохранить</button>
        </LanguageProvider>
    );
}
const map = () => drawn.maps.at(-1)!;
const field = () => screen.getByLabelText<HTMLInputElement>('Адрес');
const point = () => screen.getByTestId('point').textContent;
const open = async (props: Parameters<typeof Form>[0] = {}) => {
    const page = render(<Form {...props} />);
    await waitFor(() => expect(drawn.maps).toHaveLength(1));
    await act(async () => map().arrive());
    return page;
};
/** An answer that comes when the test says so. */
const later = () => {
    let come: (places: MapPlace[]) => void = () => {};
    answers.push(new Promise((resolve) => { come = resolve; }));
    return (places: MapPlace[]) => act(async () => come(places));
};
const find = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Найти на карте' })); }); };

beforeEach(() => {
    document.cookie = 'kezek_lang=ru; path=/';
    window.localStorage.setItem('kezek_locale', 'ru');
    drawn.maps.length = 0;
    drawn.marks.length = 0;
    asked.length = 0;
    answers = [];
    mockLoad.mockReset().mockImplementation(async () => drawn.library);
    global.fetch = jest.fn(async (url: string) => {
        asked.push(new URL(url, 'https://kelchi.test').searchParams);
        const answer = await (answers.shift() ?? []);
        return answer === 'down' ? { ok: false, status: 503, json: async () => ({ ok: false }) } : { ok: true, status: 200, json: async () => ({ ok: true, data: { places: answer } }) };
    }) as never;
});

it('a press on the map marks the entrance, and an empty field gets the address of the place', async () => {
    await open();
    expect(screen.getByText('Нажмите на карту там, где вход.')).toBeTruthy();
    answers = [[place('Ош, улица Навои, 5')]];
    await act(async () => map().press(40.51, 72.79));
    expect(point()).toBe('40.51 72.79');
    expect([...asked[0]]).toEqual([['lat', '40.51'], ['lon', '72.79']]);
    expect(field().value).toBe('Ош, улица Навои, 5');
    expect(drawn.marks).toHaveLength(1);
    expect(drawn.marks[0].place).toEqual({ lat: 40.51, lng: 72.79 });
    expect(screen.getByText('Место отмечено. Метку можно перетащить.')).toBeTruthy();

    // What the map wrote follows the mark; one map serves the whole time.
    answers = [[place('Ош, Узгенская улица')]];
    drawn.marks[0].place = { lat: 40.52, lng: 72.81 };
    await act(async () => drawn.marks[0].fire('dragend'));
    expect(point()).toBe('40.52 72.81');
    expect(field().value).toBe('Ош, Узгенская улица');
    expect(drawn.maps).toHaveLength(1);
});

it('the address typed by a person is never changed, and a press on the mark itself moves nothing', async () => {
    await open({ typed: 'Дом с синей дверью', at: { lat: 40.5, lon: 72.8 } });
    expect(map().options).toMatchObject({ center: [72.8, 40.5], zoom: 16 });
    await act(async () => map().press(40.51, 72.79));
    expect(point()).toBe('40.51 72.79');
    expect(field().value).toBe('Дом с синей дверью');
    expect(asked).toHaveLength(0);

    const mark = drawn.marks[0].options.element;
    mark.classList.add('maplibregl-marker');
    await act(async () => map().press(40.6, 72.9, mark.querySelector('circle')!));
    expect(point()).toBe('40.51 72.79');
});

it('the form waits while its address is being looked for, and no longer', async () => {
    const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить' }).disabled;
    await open({ typed: 'Навои 5', at: { lat: 40.5, lon: 72.8 } });
    expect(save()).toBe(false);
    const answer = later();
    await find();
    expect(save()).toBe(true);
    await answer([place('Ош, улица Навои, 5')]);
    expect(save()).toBe(false);

    later();
    await find();
    expect(save()).toBe(true);
    // An entrance put by hand, or other words, end the search.
    await act(async () => map().press(40.51, 72.79));
    expect(save()).toBe(false);
});

it('an address that comes after the person has begun to type, or for an older mark, is left alone', async () => {
    await open();
    let slow: (places: MapPlace[]) => void = () => {};
    answers = [new Promise((resolve) => { slow = resolve; }), [place('Ош, вторая улица')]];
    await act(async () => map().press(40.51, 72.79));
    await act(async () => map().press(40.52, 72.8));
    await act(async () => slow([place('Ош, первая улица')]));
    expect(field().value).toBe('Ош, вторая улица');

    answers = [new Promise((resolve) => { slow = resolve; })];
    await act(async () => map().press(40.53, 72.8));
    fireEvent.change(field(), { target: { value: 'Мой адрес' } });
    await act(async () => slow([place('Ош, третья улица')]));
    expect(field().value).toBe('Мой адрес');
    expect(point()).toBe('40.53 72.8');
});

it('a form that wants no address gets only the mark', async () => {
    await open({ withoutAddress: true });
    await act(async () => map().press(40.51, 72.79));
    expect(point()).toBe('40.51 72.79');
    expect(asked).toHaveLength(0);
    expect(field().value).toBe('');
});

it('the place of the old words is not put under an address that was changed meanwhile', async () => {
    await open({ typed: 'Масалиева 30' });
    const first = later();
    await find();
    expect(screen.getByRole('button', { name: /Найти на карте/ }).hasAttribute('disabled')).toBe(true);

    // The new words may be searched for at once.
    fireEvent.change(field(), { target: { value: 'Навои 5' } });
    expect(screen.getByRole('button', { name: 'Найти на карте' }).hasAttribute('disabled')).toBe(false);
    const second = later();
    await find();
    await first([place('Ош, проспект Абсамата Масалиева, 30')]);
    expect(point()).toBe('нет места');
    // The end of the first search is not the end of the second.
    expect(screen.getByRole('button', { name: /Найти на карте/ }).hasAttribute('disabled')).toBe(true);
    await second([place('Ош, улица Навои, 5', { lat: 40.53 })]);
    expect(point()).toBe('40.53 72.8');

    const third = later();
    await find();
    fireEvent.change(field(), { target: { value: 'Навои 57' } });
    await third([]);
    expect(screen.getByRole('status').textContent).toBe('');
});

it('the search goes to the house and marks it; the words of the person stay', async () => {
    await open({ typed: ' Масалиева 30 ' });
    answers = [[place('Ош, проспект Абсамата Масалиева, 30')]];
    await find();
    expect([...asked[0]]).toEqual([['q', 'Масалиева 30'], ['lat', String(map().getCenter().lat)], ['lon', String(map().getCenter().lng)]]);
    expect(point()).toBe('40.54 72.8');
    expect(map().moves).toEqual([expect.objectContaining({ center: [72.8, 40.54], zoom: 17 })]);
    expect(screen.getByRole('status').textContent).toBe('Нашли: Ош, проспект Абсамата Масалиева, 30. Проверьте, что метка стоит у входа.');
    expect(field().value).toBe(' Масалиева 30 ');
    expect(asked).toHaveLength(1);
});

it('a street without the house is only shown, several places are offered', async () => {
    await open({ typed: 'Ленина 205' });
    answers = [[place('Ош, улица Алымбек Датка', { exact: false })], [place('Ош, улица Навои, 5', { name: 'Келечек' }), place('Ош, переулок Навои, 5', { lat: 40.53 })]];
    await find();
    expect(point()).toBe('нет места');
    expect(map().moves).toEqual([expect.objectContaining({ zoom: 15 })]);
    expect(screen.getByRole('status').textContent).toContain('Дома на карте нет, нажмите там, где вход.');

    await find();
    expect(point()).toBe('нет места');
    fireEvent.click(screen.getByRole('button', { name: 'Ош, переулок Навои, 5' }));
    await waitFor(() => expect(point()).toBe('40.53 72.8'));
    expect(screen.queryByRole('button', { name: /Келечек/ })).toBeNull();
});

it('a mark that the search has not moved is said to stand where it was, until a press moves it', async () => {
    await open({ typed: 'Ленина 205', at: { lat: 40.5, lon: 72.8 } });
    answers = [[place('Ош, улица Алымбек Датка', { exact: false })], [place('Ош, проспект Абсамата Масалиева, 30')]];
    await find();
    expect(point()).toBe('40.5 72.8');
    expect(screen.getByText('Метка пока стоит на прежнем месте.')).toBeTruthy();
    await act(async () => map().press(40.51, 72.79));
    expect(screen.getByText('Место отмечено. Метку можно перетащить.')).toBeTruthy();
    await find();
    expect(point()).toBe('40.54 72.8');
    expect(screen.queryByText('Метка пока стоит на прежнем месте.')).toBeNull();
});

it('says what to do when there is nothing to look for, nothing is found or the search does not answer', async () => {
    await open({ typed: 'ул' });
    await find();
    expect(asked).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toBe('Сначала напишите адрес.');

    fireEvent.change(field(), { target: { value: 'ТЦ Табылга' } });
    answers = [[], 'down'];
    await find();
    expect(screen.getByRole('status').textContent).toContain('Такого адреса карта не знает.');
    await find();
    expect(screen.getByRole('status').textContent).toContain('Поиск сейчас не отвечает.');
    expect(screen.getByRole('button', { name: 'Найти на карте' }).hasAttribute('disabled')).toBe(false);
});

describe('«Я сейчас здесь»', () => {
    const phone = (answer: { accuracy?: number; refused?: number }) => Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
            getCurrentPosition: (ok: PositionCallback, failed: PositionErrorCallback) => (answer.refused
                ? failed({ code: answer.refused } as GeolocationPositionError)
                : ok({ coords: { latitude: 40.522, longitude: 72.801, accuracy: answer.accuracy } } as GeolocationPosition)),
        },
    });
    const here = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Я сейчас здесь' })); }); };
    afterEach(() => { delete (navigator as { geolocation?: unknown }).geolocation; });

    it('marks the place of a phone that knows it well, and only shows a rough one', async () => {
        await open({ typed: 'Мой адрес' });
        phone({ accuracy: 900 });
        await here();
        expect(point()).toBe('нет места');
        expect(map().moves).toEqual([expect.objectContaining({ zoom: 15 })]);
        expect(screen.getByRole('status').textContent).toContain('известно только примерно');

        phone({ accuracy: 20 });
        await here();
        expect(point()).toBe('40.522 72.801');
        expect(map().moves.at(-1)).toMatchObject({ center: [72.801, 40.522], zoom: 17 });
    });

    describe('while the phone is still looking for itself', () => {
        let know: PositionCallback = () => {};
        const answer = () => act(async () => know({ coords: { latitude: 40.6, longitude: 72.9, accuracy: 30 } } as GeolocationPosition));
        beforeEach(() => Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok: PositionCallback) => { know = ok; } } }));

        it('an entrance marked by hand stays', async () => {
            await open({ typed: 'Мой адрес' });
            await here();
            expect(screen.getByRole('button', { name: /Я сейчас здесь/ }).hasAttribute('disabled')).toBe(true);
            await act(async () => map().press(40.51, 72.79));
            expect(screen.getByRole('button', { name: 'Я сейчас здесь' }).hasAttribute('disabled')).toBe(false);
            await answer();
            expect(point()).toBe('40.51 72.79');
            expect(map().moves).toEqual([]);
        });

        it('a mark in the hand is not taken away', async () => {
            await open({ typed: 'Мой адрес', at: { lat: 40.5, lon: 72.8 } });
            await here();
            const [mark] = drawn.marks;
            await act(async () => mark.fire('dragstart'));
            await answer();
            expect(drawn.marks).toEqual([mark]);
            mark.place = { lat: 40.52, lng: 72.81 };
            await act(async () => mark.fire('dragend'));
            expect(point()).toBe('40.52 72.81');
        });

        it('a page that was left asks for nothing more', async () => {
            const page = await open();
            await here();
            page.unmount();
            await answer();
            expect(map().moves).toEqual([]);
            expect(asked).toHaveLength(0);
        });
    });

    it.each([[1, 'Доступ к местоположению закрыт.'], [3, 'Не удалось узнать, где вы.']])('a refusal %s is explained', async (refused, words) => {
        await open();
        phone({ refused });
        await here();
        expect(screen.getByRole('status').textContent).toContain(words);
    });
});

it('without the map the address is typed by hand, and the map can be asked for again', async () => {
    mockLoad.mockRejectedValueOnce(new Error('no network'));
    render(<Form />);
    expect(await screen.findByText('Не удалось загрузить карту')).toBeTruthy();
    expect(screen.getByText('Карта временно недоступна. Введите адрес филиала вручную.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Найти на карте' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку карты' }));
    await waitFor(() => expect(drawn.maps).toHaveLength(1));
    await act(async () => map().arrive());
    expect(screen.queryByText('Не удалось загрузить карту')).toBeNull();
    expect(screen.getByRole('button', { name: 'Найти на карте' }).hasAttribute('disabled')).toBe(false);
});

it('a network that keeps silent is given up after twenty seconds', async () => {
    jest.useFakeTimers();
    try {
        mockLoad.mockImplementation(() => new Promise(() => {}));
        render(<Form />);
        expect(screen.getByText('Загрузка карты...')).toBeTruthy();
        await act(async () => { jest.advanceTimersByTime(20_000); });
        expect(screen.getByText('Не удалось загрузить карту')).toBeTruthy();
    } finally {
        jest.useRealTimers();
    }
});
