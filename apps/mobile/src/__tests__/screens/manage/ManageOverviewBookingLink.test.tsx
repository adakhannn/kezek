import React from 'react';
import { Alert, PixelRatio, Share, StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { launchChecklistFixture, ALL_LAUNCH_STEPS } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';
import QrCode, { qrRows } from '../../../components/ui/QrCode';
import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { openWebAsCurrentUser } from '../../../lib/webLinks';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageOverviewScreen from '../../../screens/manage/overview/ManageOverviewScreen';
import type { DashboardOverview } from '../../../screens/manage/overview/overviewData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const t = createTranslate('ru');
const LINK = 'https://kelchi.kg/b/low-fade';

function overview(overrides: Partial<DashboardOverview> = {}): DashboardOverview {
    return {
        staffApplications: { pending: 0 }, bizName: 'Low Fade', bizCity: null, formattedDate: '2026-11-26T06:00:00Z',
        timezone: 'Asia/Bishkek', bookingsToday: 0, staffActive: 0, servicesActive: 0, branchesCount: 0,
        launchChecklist: launchChecklistFixture(), needOnboarding: true, canAddSelfAsStaff: false,
        bookingLink: LINK, ratingScore: null, ratingConfigScope: null, ratingWeights: null,
        ...overrides,
    };
}

function serve(data: DashboardOverview) {
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint === '/api/dashboard/overview') return { ok: true, data };
        return { ok: true };
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ManageOverviewScreen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

describe('owner home: «Ваша ссылка для клиентов» (the website card)', () => {
    test('shows the server link and says it starts working after the launch steps', async () => {
        serve(overview());
        renderScreen();

        expect(await screen.findByTestId('overview-booking-link', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(t('ops.home.bookingLink.title'))).toBeTruthy();
        expect(screen.getByTestId('overview-booking-link-url').props.children).toBe(LINK);
        expect(screen.getByText(t('ops.home.bookingLink.notBookable'))).toBeTruthy();
    });

    test('a business that takes bookings with a step left: only a part cannot be booked', async () => {
        serve(overview({ launchChecklist: launchChecklistFixture(['branch', 'services', 'staff', 'serviceStaff'], { staffSchedule: 1 }, true) }));
        renderScreen();
        expect(await screen.findByText(t('ops.home.bookingLink.notReady'), {}, { timeout: 5000 })).toBeTruthy();
    });

    test('a ready business gets the sharing text instead', async () => {
        serve(overview({ launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS.slice(0, 5)), needOnboarding: false }));
        renderScreen();

        expect(await screen.findByText(t('ops.home.bookingLink.description'), {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText(t('ops.home.bookingLink.notReady'))).toBeNull();
    });

    test('a place out of the catalogue: the card says that only this link opens it', async () => {
        serve(overview({ inCatalog: false }));
        renderScreen();
        expect((await screen.findByTestId('overview-booking-link-only', {}, { timeout: 5000 })).props.children).toBe(t('ops.home.bookingLink.linkOnly'));
        screen.unmount();
        // In the catalogue, and with a server that does not say: nothing is written.
        serve(overview());
        renderScreen();
        expect(await screen.findByTestId('overview-booking-link', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-booking-link-only')).toBeNull();
    });

    test('«Поделиться» opens the share sheet with the link, «Скопировать» with the bare link', async () => {
        const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
        serve(overview());
        renderScreen();

        fireEvent.press(await screen.findByTestId('overview-booking-link-share', {}, { timeout: 5000 }));
        expect(share).toHaveBeenLastCalledWith({ message: t('ops.home.bookingLink.shareText', { name: 'Low Fade', url: LINK }), url: LINK });
        fireEvent.press(screen.getByTestId('overview-booking-link-copy'));
        expect(share).toHaveBeenLastCalledWith({ message: LINK, url: LINK });
        share.mockRestore();
    });

    test('the QR code of the link is drawn in the app', async () => {
        serve(overview());
        renderScreen();

        fireEvent.press(await screen.findByTestId('overview-booking-link-qr-toggle', {}, { timeout: 5000 }));
        const qr = screen.getByTestId('overview-booking-link-qr');
        expect(qr.props.accessibilityLabel).toBe(t('ops.home.bookingLink.qrAlt'));
        expect(screen.getByText(t('ops.home.bookingLink.qrSaveHint'))).toBeTruthy();
        fireEvent.press(screen.getByTestId('overview-booking-link-qr-toggle'));
        expect(screen.queryByTestId('overview-booking-link-qr')).toBeNull();
    });

    test('«Тексты и плакаты» opens the page of the website signed in; when it cannot, it says so', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        serve(overview());
        renderScreen();

        fireEvent.press(await screen.findByTestId('overview-booking-link-texts', {}, { timeout: 5000 }));
        expect(openWebAsCurrentUser).toHaveBeenLastCalledWith('/dashboard/share');
        expect(alert).not.toHaveBeenCalled();

        (openWebAsCurrentUser as jest.Mock).mockRejectedValueOnce(new Error('offline'));
        fireEvent.press(screen.getByTestId('overview-booking-link-texts'));
        await waitFor(() => expect(alert).toHaveBeenCalledWith(t('share.openFailed.title'), t('share.openFailed.text')));
        alert.mockRestore();
    });

    test('an older server without the link: no card', async () => {
        serve(overview({ bookingLink: undefined }));
        renderScreen();

        expect(await screen.findByTestId('overview-launch', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-booking-link')).toBeNull();
    });
});

describe('owner home: «Kelchi в этом месяце» (audit P18, the website card)', () => {
    test('three numbers of the month with the website wording', async () => {
        serve(overview({ kezekMonth: { from: '2026-12-01', onlineBookings: 14, newClients: 0, reviews: 3 } }));
        renderScreen();

        expect(await screen.findByText('Kelchi в этом месяце', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('overview-kezek-month-onlineBookings').props.accessibilityLabel).toBe('Онлайн-записи: 14');
        // A real zero is shown: it is what the month brought so far.
        expect(screen.getByTestId('overview-kezek-month-newClients').props.accessibilityLabel).toBe('Новые клиенты: 0');
        expect(screen.getByTestId('overview-kezek-month-reviews').props.accessibilityLabel).toBe('Новые отзывы: 3');
        expect(screen.getByText(t('ops.home.kezekMonth.hint'))).toBeTruthy();
    });

    test.each([['null (the server could not read it)', null], ['missing (an older server)', undefined]])('%s: no card, the page stays', async (_name, kezekMonth) => {
        serve(overview({ kezekMonth }));
        renderScreen();

        expect(await screen.findByTestId('overview-metric-bookingsToday', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-kezek-month')).toBeNull();
    });
});

describe('QrCode', () => {
    test.each([1, 2, 2.625, 3.5])('on a screen of density %s every module is a whole number of pixels', (density) => {
        const get = jest.spyOn(PixelRatio, 'get').mockReturnValue(density);
        render(<QrCode value={LINK} size={220} label="QR" testID="qr" />);
        const { width, padding } = StyleSheet.flatten(screen.getByTestId('qr').props.style) as { width: number; padding: number };
        const cell = (padding * density) / 2;
        expect(cell).toBeCloseTo(Math.round(cell), 6);
        expect(cell).toBeGreaterThanOrEqual(1);
        expect(width).toBeLessThanOrEqual(220);
        get.mockRestore();
    });
});

describe('qrRows', () => {
    test('encodes the link as a square matrix with the three finder patterns', () => {
        const { size, rows } = qrRows(LINK);
        expect(size).toBeGreaterThanOrEqual(21);
        expect(rows).toHaveLength(size);
        for (const runs of rows) expect(runs.reduce((sum, run) => sum + run.length, 0)).toBe(size);
        // Every finder pattern starts its row with seven dark modules.
        expect(rows[0][0]).toEqual({ dark: true, length: 7 });
        expect(rows[0].at(-1)).toEqual({ dark: true, length: 7 });
        expect(rows[size - 1][0]).toEqual({ dark: true, length: 7 });
    });
});
