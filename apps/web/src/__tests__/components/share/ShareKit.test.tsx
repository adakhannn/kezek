/** @jest-environment jsdom */

import { shareText } from '@shared-client/shareTexts';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ShareKit } from '@/components/share/ShareKit';
import { drawPoster } from '@/components/share/posterDrawing';
import { logError } from '@/lib/log';
import type { Share, ShareTarget } from '@/lib/shareTargets';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));
// What is drawn and how the file is built have their own tests.
jest.mock('@/components/share/posterDrawing', () => ({
    ...jest.requireActual('@/components/share/posterDrawing'), drawPoster: jest.fn(),
}));
jest.mock('@/components/share/posterPdf', () => ({ sheetPdf: () => new Uint8Array([1]) }));

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    jest.mocked(useLanguage).mockReturnValue({ locale, setLocale: jest.fn(), t: (key: string, fallback?: string) => dictionary[key as keyof typeof dictionary] ?? fallback ?? key });
    return dictionary;
}

const address = 'kelchi.kg/b/salon-ak';
const BUSINESS: ShareTarget = { kind: 'business', id: 'biz-1', url: `https://${address}`, words: { name: 'Салон Ак', place: null, address }, branch: null };
const BRANCH: ShareTarget = { kind: 'branch', id: 'branch-1', url: `https://${address}?branch=1`, words: { name: 'Салон Ак', place: 'Центр', address }, branch: null };
const MASTER: ShareTarget = { kind: 'master', id: 'staff-1', url: `https://${address}?staff=1`, words: { name: 'Айгуль', place: 'Салон Ак', address }, branch: 'Центр' };
const share = (more: Partial<Share> = {}): Share => ({ bookable: true, targets: [BUSINESS, BRANCH, MASTER], waiting: [], overPlan: [], ...more });

const writeText = jest.fn();
let files = 0;

beforeEach(() => {
    jest.clearAllMocks();
    files = 0;
    writeText.mockResolvedValue(undefined);
    setLanguage('ru');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
    Object.defineProperty(document, 'fonts', { value: { load: jest.fn().mockResolvedValue([]) }, configurable: true });
    HTMLCanvasElement.prototype.getContext = jest.fn(() => ({})) as never;
    HTMLCanvasElement.prototype.toBlob = function toBlob(done: BlobCallback) { done(new Blob(['sheet'], { type: 'image/jpeg' })); };
    Object.assign(Blob.prototype, { arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) });
    URL.createObjectURL = jest.fn(() => `blob:${files += 1}`);
    URL.revokeObjectURL = jest.fn();
});

const open = async (props: Partial<Parameters<typeof ShareKit>[0]> = {}) => {
    const page = render(<ShareKit share={share()} cabinet="owner" back="/dashboard" {...props} />);
    await act(async () => undefined);
    return page;
};
const choose = async (id: string) => { await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: id } }); }); };
const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };

describe('ShareKit', () => {
    it.each(['ru', 'ky', 'en'] as const)('shows the link of the business, where to put it, the texts and the poster in %s', async (locale) => {
        const dictionary = setLanguage(locale);
        await open();

        expect(screen.getByRole('heading', { level: 1, name: dictionary['share.title'] })).toBeTruthy();
        expect(screen.getByRole('link', { name: new RegExp(dictionary['dashboard.nav.home']) }).getAttribute('href')).toBe('/dashboard');
        expect(screen.getByTestId('share-url').textContent).toBe(BUSINESS.url);
        for (const place of ['instagram', 'story', 'whatsapp', 'gis'] as const) expect(screen.getByText(dictionary[`share.where.${place}`])).toBeTruthy();
        expect(screen.getByRole('img', { name: dictionary['share.poster.alt'].replace('{name}', 'Салон Ак') })).toBeTruthy();
        // The clients speak Russian and Kyrgyz, whatever the cabinet is in.
        expect(screen.getByTestId('share-text-answer').textContent).toContain(shareText('answer', 'business', locale === 'ky' ? 'ky' : 'ru', BUSINESS.url));
    });

    it('changes the link, the texts and the poster together', async () => {
        await open();
        expect(screen.getByText(ru['share.whose.business'])).toBeTruthy();
        expect(drawPoster).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 'large', BUSINESS.words, expect.objectContaining({ path: expect.stringMatching(/^M/) }));

        await choose(MASTER.id);

        expect(screen.getByTestId('share-url').textContent).toBe(MASTER.url);
        expect(screen.getByText(ru['share.whose.master'])).toBeTruthy();
        expect(screen.getByTestId('share-text-greeting').textContent).toContain(shareText('greeting', 'master', 'ru', MASTER.url));
        // A card at the mirror is what a master needs first.
        expect(drawPoster).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 'small', MASTER.words, expect.anything());
        expect(screen.getByRole('link', { name: ru['share.poster.download'] }).getAttribute('download')).toBe('Плакат A6 Айгуль.pdf');
        // Nobody but the business has a card in 2ГИС.
        expect(screen.queryByText(ru['share.where.gis'])).toBeNull();
    });

    it('names the masters with their branch and opens on the one whose page led here', async () => {
        await open({ opened: MASTER.id });
        expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe(MASTER.id);
        expect(screen.getByRole('option', { name: 'Айгуль · Центр' })).toBeTruthy();
        expect(screen.getByTestId('share-url').textContent).toBe(MASTER.url);
    });

    it('opens on the business when that branch has closed meanwhile', async () => {
        await open({ opened: 'gone' });
        expect(screen.getByTestId('share-url').textContent).toBe(BUSINESS.url);
    });

    it('copies the text under the button and says so there', async () => {
        await open();
        const story = within(screen.getByTestId('share-text-story'));
        await press(story.getByRole('button', { name: `Скопировать: ${ru['share.texts.story']}` }));

        expect(writeText).toHaveBeenCalledWith(shareText('story', 'business', 'ru', BUSINESS.url));
        expect(story.getByRole('button').textContent).toBe('Скопировано');
        expect(story.getByRole('status').textContent).toBe('Скопировано');
        expect(within(screen.getByTestId('share-text-profile')).getByRole('button').textContent).toBe('Скопировать');
    });

    it('asks to copy by hand where the browser refuses', async () => {
        writeText.mockRejectedValue(new Error('denied'));
        await open();
        const answer = within(screen.getByTestId('share-text-answer'));
        await press(answer.getByRole('button'));
        expect(answer.getByRole('status').textContent).toBe(ru['share.copyFailed']);
    });

    it('gives the texts in the other language of the clients', async () => {
        await open();
        await press(screen.getByRole('radio', { name: 'Кыргызча' }));
        const profile = within(screen.getByTestId('share-text-profile'));
        expect(profile.getByText(shareText('profile', 'business', 'ky', BUSINESS.url)).getAttribute('lang')).toBe('ky');
    });

    it('sends the link by the phone, and copies it where there is no such sheet', async () => {
        await open();
        await press(screen.getByRole('button', { name: ru['dashboard.bookingLink.share'] }));
        expect(writeText).toHaveBeenCalledWith(BUSINESS.url);

        const send = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'share', { value: send, configurable: true });
        await press(screen.getByRole('button', { name: ru['dashboard.bookingLink.share'] }));
        expect(send).toHaveBeenCalledWith({ title: 'Салон Ак', text: 'Запишитесь онлайн в Салон Ак', url: BUSINESS.url });
        expect(writeText).toHaveBeenCalledTimes(1);
    });

    it('says who is not in the list and where the owner puts it right', async () => {
        await open({ share: share({ waiting: ['Чолпон', 'Бек'], overPlan: ['Нурлан'] }) });
        expect(screen.getByText(ru['share.waiting'].replace('{names}', 'Чолпон, Бек'))).toBeTruthy();
        expect(screen.getByText(ru['share.overPlan'].replace('{names}', 'Нурлан'))).toBeTruthy();
        expect(screen.getByRole('link', { name: ru['dashboard.nav.staff'] }).getAttribute('href')).toBe('/dashboard/staff');
        expect(screen.getByRole('link', { name: ru['dashboard.nav.billing'] }).getAttribute('href')).toBe('/dashboard/billing');
    });

    it('does not send an administrator to the pages of the owner', async () => {
        await open({ share: share({ waiting: ['Чолпон'], overPlan: ['Нурлан'] }), cabinet: 'administrator', back: '/administrator?branch=branch-1' });
        expect(screen.getByRole('link', { name: new RegExp(ru['administrator.title']) }).getAttribute('href')).toBe('/administrator?branch=branch-1');
        expect(screen.queryByRole('link', { name: ru['dashboard.nav.staff'] })).toBeNull();
        expect(screen.queryByRole('link', { name: ru['dashboard.nav.billing'] })).toBeNull();
    });

    it('says that nobody can book yet, and nothing about each master then', async () => {
        await open({ share: share({ bookable: false, targets: [BUSINESS], waiting: ['Чолпон'] }) });
        expect(screen.getByText(ru['dashboard.bookingLink.notBookable'])).toBeTruthy();
        expect(screen.queryByText(/Чолпон/)).toBeNull();
        // One link leaves nothing to choose.
        expect(screen.queryByRole('combobox')).toBeNull();
    });

    describe('in the cabinet of a master', () => {
        it('has only their own link, in their own words', async () => {
            await open({ share: share({ targets: [MASTER] }), cabinet: 'master', back: '/staff' });
            expect(screen.getByText(ru['share.lead.master'])).toBeTruthy();
            expect(screen.queryByRole('combobox')).toBeNull();
            expect(screen.getByTestId('share-url').textContent).toBe(MASTER.url);
        });

        it.each([['share.waiting.master', { waiting: ['Айгуль'] }], ['share.overPlan.master', { overPlan: ['Айгуль'] }]] as const)('explains why there is no link: %s', async (key, more) => {
            await open({ share: share({ targets: [], ...more }), cabinet: 'master', back: '/staff' });
            expect(screen.getByText(ru[key])).toBeTruthy();
            expect(screen.queryByTestId('share-url')).toBeNull();
            expect(drawPoster).not.toHaveBeenCalled();
        });
    });
});

describe('SharePoster', () => {
    it('draws the other size when it is chosen and forgets the former sheet', async () => {
        await open();
        const first = screen.getByRole('link', { name: ru['share.poster.download'] }).getAttribute('href');
        await press(screen.getByRole('radio', { name: ru['share.poster.small'] }));

        expect(drawPoster).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 'small', BUSINESS.words, expect.anything());
        expect(screen.getByText(ru['share.poster.small.note'])).toBeTruthy();
        const link = screen.getByRole('link', { name: ru['share.poster.download'] });
        expect(link.getAttribute('href')).not.toBe(first);
        expect(link.getAttribute('download')).toBe('Плакат A6 Салон Ак.pdf');
        expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    });

    it('names the file without the signs Windows refuses', async () => {
        await open({ share: share({ targets: [{ ...BUSINESS, words: { ...BUSINESS.words, name: 'Салон «А/Б»: "Ак"?' } }] }) });
        expect(screen.getByRole('link', { name: ru['share.poster.download'] }).getAttribute('download')).toBe('Плакат A4 Салон «А Б» Ак.pdf');
    });

    it('sends the file itself where the phone can', async () => {
        const send = jest.fn().mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }));
        Object.defineProperty(navigator, 'share', { value: send, configurable: true });
        Object.defineProperty(navigator, 'canShare', { value: ({ files: sent }: ShareData) => sent?.[0]?.type === 'application/pdf', configurable: true });
        await open();
        await press(screen.getByRole('button', { name: ru['share.poster.send'] }));
        expect(send.mock.calls[0][0].files[0].name).toBe('Плакат A4 Салон Ак.pdf');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('has no button to send where the browser cannot', async () => {
        await open();
        expect(screen.queryByRole('button', { name: ru['share.poster.send'] })).toBeNull();
    });

    it('says when it was not drawn and tries again', async () => {
        jest.mocked(drawPoster).mockImplementationOnce(() => { throw new Error('no memory'); });
        await open();
        expect(screen.getByText(ru['share.poster.failed'])).toBeTruthy();
        expect(screen.queryByRole('link', { name: ru['share.poster.download'] })).toBeNull();
        expect(logError).toHaveBeenCalledTimes(1);

        await press(screen.getByRole('button', { name: ru['common.loadFailed.retry'] }));
        expect(screen.queryByText(ru['share.poster.failed'])).toBeNull();
        expect(screen.getByRole('link', { name: ru['share.poster.download'] })).toBeTruthy();
    });

    it('frees the picture and the file when the page is left', async () => {
        const { unmount } = await open();
        unmount();
        await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2));
    });
});
