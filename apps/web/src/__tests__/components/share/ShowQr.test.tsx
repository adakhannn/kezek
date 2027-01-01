/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ShareKit } from '@/components/share/ShareKit';
import { ShowQr } from '@/components/share/ShowQr';
import { downloadQr, qrFileName } from '@/components/share/downloadQr';
import type { ShareTarget } from '@/lib/shareTargets';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/components/share/SharePoster', () => ({ SharePoster: () => null }));
jest.mock('@/components/share/downloadQr', () => ({ ...jest.requireActual('@/components/share/downloadQr'), downloadQr: jest.fn().mockResolvedValue(undefined) }));

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    jest.mocked(useLanguage).mockReturnValue({ locale, setLocale: jest.fn(), t: (key: string, fallback?: string) => dictionary[key as keyof typeof dictionary] ?? fallback ?? key });
    return dictionary;
}

const address = 'kelchi.kg/b/salon-ak';
const BUSINESS: ShareTarget = { kind: 'business', id: 'biz-1', url: `https://${address}`, words: { name: 'Салон Ак', place: null, address }, branch: null };
const BRANCH: ShareTarget = { kind: 'branch', id: 'branch-1', url: `https://${address}?branch=1`, words: { name: 'Салон Ак', place: 'Центр', address }, branch: null };
const MASTER: ShareTarget = { kind: 'master', id: 'staff-1', url: `https://${address}?staff=1`, words: { name: 'Айгуль Осмонова', place: 'Салон Ак', address }, branch: 'Центр' };
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const dialog = () => within(screen.getByRole('dialog'));

beforeEach(() => { jest.clearAllMocks(); setLanguage('ru'); });
afterEach(() => { Reflect.deleteProperty(navigator, 'wakeLock'); });

describe('«Показать QR»', () => {
    it.each(['ru', 'ky', 'en'] as const)('a master opens their own code in one press, in %s', async (locale) => {
        const dictionary = setLanguage(locale);
        render(<ShowQr target={MASTER} own />);
        expect(screen.queryByRole('dialog')).toBeNull();
        await press(dictionary['share.qr.show']);

        expect(dialog().getByRole('heading', { name: dictionary['share.qr.own'] })).toBeTruthy();
        const code = dialog().getByRole('img', { name: dictionary['share.qr.alt'].replace('{name}', locale === 'en' ? 'Aygul Osmonova' : 'Айгуль Осмонова') });
        // On the sign of Kelchi, with the name on it.
        expect(dialog().getByTestId('qr-frame').textContent).toBe(locale === 'en' ? 'Aygul OsmonovaSalon Ak' : 'Айгуль ОсмоноваСалон Ак');
        expect(code.querySelectorAll('path').length).toBeGreaterThan(0);
        expect(dialog().getByText(dictionary['share.qr.hint.own'])).toBeTruthy();
        // The camera does not work: the address can be read out.
        expect(dialog().getByTestId('qr-url').textContent).toBe(MASTER.url);
        expect(dialog().queryByRole('combobox')).toBeNull();
    });

    it('is saved as a picture under the name of the master', async () => {
        render(<ShowQr target={MASTER} />);
        await press(ru['share.qr.show']);
        await press(ru['share.qr.download']);
        expect(downloadQr).toHaveBeenCalledWith(dialog().getByRole('img'), 'kelchi-salon-ak-aygul-osmonova-qr', MASTER.words);
        expect(qrFileName(BUSINESS)).toBe('kelchi-salon-ak-qr');
        expect(qrFileName(BRANCH)).toBe('kelchi-salon-ak-tsentr-qr');
        // Nothing of the name is left: the file still has one.
        expect(qrFileName({ ...MASTER, words: { ...MASTER.words, name: '✂️' } })).toBe('kelchi-salon-ak-qr');
    });

    it('keeps the screen lit while the code is on it, and lets it go after', async () => {
        const release = jest.fn().mockResolvedValue(undefined);
        const request = jest.fn().mockResolvedValue({ release });
        Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
        render(<ShowQr target={MASTER} />);
        expect(request).not.toHaveBeenCalled();
        await press(ru['share.qr.show']);
        expect(request).toHaveBeenCalledWith('screen');
        await press(ru['common.closeDialog']);
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    });

    it('waits while the link is being read', () => {
        render(<ShowQr target={null} />);
        expect(screen.getByRole('button', { name: ru['share.qr.show'] })).toHaveProperty('disabled', true);
    });
});

describe('the code on «Как рассказать клиентам»', () => {
    const share = { bookable: true, targets: [BUSINESS, BRANCH, MASTER], waiting: [], overPlan: [] };

    it('is of whoever the page is about', async () => {
        render(<ShareKit share={share} cabinet="owner" back="/dashboard" opened={BRANCH.id} />);
        await press(ru['share.qr.show']);
        expect(dialog().getByTestId('qr-url').textContent).toBe(BRANCH.url);
        expect(dialog().getByText('Центр', { selector: 'p' })).toBeTruthy();
        expect(dialog().getByText(ru['share.qr.hint.place'])).toBeTruthy();
    });

    it('is on the screen at once for the administrator who came for it; another master is one choice away, and the page follows', async () => {
        render(<ShareKit share={share} cabinet="administrator" back="/administrator" opened={MASTER.id} withQr />);
        expect(dialog().getByTestId('qr-url').textContent).toBe(MASTER.url);
        expect(dialog().getByText(ru['share.qr.hint.master'])).toBeTruthy();
        await act(async () => { fireEvent.change(dialog().getByRole('combobox', { name: new RegExp(ru['share.qr.whose']) }), { target: { value: BUSINESS.id } }); });
        expect(dialog().getByTestId('qr-url').textContent).toBe(BUSINESS.url);
        await press(ru['common.closeDialog']);
        expect(screen.getByTestId('share-url').textContent).toBe(BUSINESS.url);
    });

    it('stays closed while nobody can be booked at all: the page says why', () => {
        render(<ShareKit share={{ ...share, bookable: false }} cabinet="administrator" back="/administrator" withQr />);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByText(ru['dashboard.bookingLink.notBookable'])).toBeTruthy();
    });

    it('nobody can be booked: nothing to show', () => {
        render(<ShareKit share={{ ...share, targets: [], waiting: ['Айгуль'] }} cabinet="master" back="/staff" withQr />);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('button', { name: ru['share.qr.show'] })).toBeNull();
    });
});
