/**
 * «Помощь» (docs/HELP.md): the app shows the guides of the client, the master and the owner itself and opens the site for
 * the administrator and the tablet; every quoted button is a real one, in the words of the chosen language.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { HELP_APP_ROLES, helpGuide } from '@shared-client/help';
import { Linking } from 'react-native';

import { HelpRow } from '../../../components/HelpRow';
import { createTranslate, type MobileI18nKey } from '../../../i18n';
import HelpScreen from '../../../screens/help/HelpScreen';

const mockNavigate = jest.fn();
const mockPush = jest.fn();
const mockSetOptions = jest.fn();
const mockShowToast = jest.fn();
let mockParams: { role?: string; topic?: string } | undefined;

jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, push: mockPush, setOptions: mockSetOptions }),
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const LOCALES = ['ru', 'ky', 'en'] as const;

describe('«Помощь»', () => {
    let openUrl: jest.SpyInstance;
    beforeEach(() => {
        jest.clearAllMocks();
        mockParams = undefined;
        openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    });
    afterEach(() => openUrl.mockRestore());

    test('the list: three guides open here, the administrator and the tablet on the site', () => {
        render(<HelpScreen />);
        fireEvent.press(screen.getByTestId('help-master'));
        expect(mockPush).toHaveBeenCalledWith('Help', { role: 'master' });
        expect(openUrl).not.toHaveBeenCalled();
        fireEvent.press(screen.getByTestId('help-administrator'));
        fireEvent.press(screen.getByTestId('help-reception'));
        expect(openUrl.mock.calls.map(([url]) => url)).toEqual([
            expect.stringMatching(/\/help\/administrator\?lang=ru$/),
            expect.stringMatching(/\/help\/reception\?lang=ru$/),
        ]);
        expect(mockPush).toHaveBeenCalledTimes(1);
    });

    test('a browser that does not open: the address is told', async () => {
        openUrl.mockRejectedValueOnce(new Error('no browser'));
        render(<HelpScreen />);
        fireEvent.press(screen.getByTestId('help-administrator'));
        await Promise.resolve();
        await Promise.resolve();
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('kelchi.kg/help/administrator'), 'error');
    });

    test('a guide: its title in the header, one topic unfolded at a time, numbered steps', () => {
        mockParams = { role: 'master' };
        render(<HelpScreen />);
        const guide = helpGuide('master', 'ru', 'app', (key) => createTranslate('ru')(key as MobileI18nKey));
        expect(mockSetOptions).toHaveBeenCalledWith(expect.objectContaining({ title: guide.title }));
        const [first, second] = guide.chapters[0].topics;
        for (const { title } of guide.chapters) expect(screen.getByRole('header', { name: title })).toBeTruthy();
        expect(screen.getByText(guide.plan!.items[0][1])).toBeTruthy();
        const stepOf = (topic: typeof first, index: number) => `${index + 1}. ${topic.steps[index].map(({ text }) => text).join('')}`;
        expect(screen.queryByLabelText(stepOf(first, 0))).toBeNull();

        fireEvent.press(within(screen.getByTestId(`help-topic-${first.id}`)).getByRole('button'));
        first.steps.forEach((_, index) => expect(screen.getByLabelText(stepOf(first, index))).toBeTruthy());

        fireEvent.press(within(screen.getByTestId(`help-topic-${second.id}`)).getByRole('button'));
        expect(screen.queryByLabelText(stepOf(first, 0))).toBeNull();
        expect(screen.getByLabelText(stepOf(second, 0))).toBeTruthy();
    });

    test('the presentation opens as a file of the site; the client has none', () => {
        mockParams = { role: 'owner' };
        const { unmount } = render(<HelpScreen />);
        fireEvent.press(screen.getByTestId('help-slides'));
        expect(openUrl).toHaveBeenCalledWith(expect.stringMatching(/\/slides\/ru\/kelchi-owner\.pdf$/));
        unmount();
        mockParams = { role: 'client' };
        render(<HelpScreen />);
        expect(screen.queryByTestId('help-slides')).toBeNull();
    });

    test('a topic asked for by the link is unfolded at once', () => {
        mockParams = { role: 'owner', topic: 'launch' };
        render(<HelpScreen />);
        expect(within(screen.getByTestId('help-topic-launch')).getByRole('button', { name: /.+/, expanded: true })).toBeTruthy();
    });

    test('the topic about the tablet leads to its guide on the site', () => {
        mockParams = { role: 'owner', topic: 'tablet' };
        render(<HelpScreen />);
        fireEvent.press(within(screen.getByTestId('help-topic-tablet')).getByText(/Читать дальше/));
        expect(openUrl).toHaveBeenCalledWith(expect.stringMatching(/\/help\/reception\?lang=ru$/));
    });

    test.each(LOCALES)('every button named in the guides of the app has its words (%s)', (locale) => {
        const t = createTranslate(locale);
        for (const role of HELP_APP_ROLES) {
            for (const { id, steps, note } of helpGuide(role, locale, 'app', (key) => t(key as MobileI18nKey)).chapters.flatMap(({ topics }) => topics)) {
                for (const { text, label } of [...steps.flat(), ...(note ?? [])]) {
                    expect(`${role}/${id}: ${text}`).not.toMatch(/[{}]/);
                    if (label) expect(text).not.toMatch(/^[a-z][\w.]*\.\w+$/i);
                }
            }
        }
    });

    test('the row of a cabinet opens the guide of its role, the one of the profile the list', () => {
        render(<HelpRow role="owner" />);
        fireEvent.press(screen.getByTestId('help-row'));
        expect(mockNavigate).toHaveBeenLastCalledWith('Help', { role: 'owner' });
        screen.unmount();
        render(<HelpRow />);
        fireEvent.press(screen.getByTestId('help-row'));
        expect(mockNavigate).toHaveBeenLastCalledWith('Help', undefined);
    });
});
