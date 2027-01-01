import { Share } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '@shared-client/api';
import type { GiftCertificateCard } from '@shared-client/giftCertificates';

import { apiRequest } from '../../../lib/api';
import { openWebAsCurrentUser } from '../../../lib/webLinks';
import ManageGiftCertificatesScreen from '../../../screens/manage/certificates/ManageGiftCertificatesScreen';
import { addDays, addYear } from '../../../screens/manage/certificates/certificatesData';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import FinanceCertificatesSection from '../../../screens/manage/finance/FinanceCertificatesSection';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}` }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
    useRoute: () => ({ params: { bizId: 'biz-1', bizName: 'Айжан', tz: 'Asia/Bishkek' } }),
}));
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn(async () => false) }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
jest.setTimeout(20000);

const CARD: GiftCertificateCard = {
    id: 'c-1', code: '7KQM2X9DVT4B', version: 3, amount: 2000, left: 500, used: 1500, paymentMethod: 'cash',
    recipientName: 'Айгуль', giverName: 'Бакыт', validUntil: '2027-12-31', soldAt: '2027-01-01T06:00:00Z', branchId: null,
    cancelledAt: null, refundAmount: null, cancelReason: null, state: 'active', soldByName: 'Айжан', inOpenShift: false,
    uses: [{ id: 'u-1', date: '2027-01-02', amount: 1500, serviceName: 'Окрашивание', price: 1500, staffName: 'Нурай' }],
    events: [{ kind: 'sold', at: '2027-01-01T06:00:00Z', amount: 2000, validUntil: null, actorName: 'Айжан', staffName: null }],
};
let sections: Record<string, string> = {};
let post: (path: string, body: Record<string, unknown>) => unknown = () => ({ ok: true, data: CARD });
const posts = () => api.mock.calls.filter(([path, init]) => path.startsWith('/api/dashboard/gift-certificates') && init?.method === 'POST')
    .map(([path, init]) => ({ path: path.replace('/api/dashboard/gift-certificates', ''), body: JSON.parse(init?.body as string), key: (init?.headers as Record<string, string>)['Idempotency-Key'] }));
const show = (node = <ManageGiftCertificatesScreen />) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    sections = {};
    post = () => ({ ok: true, data: CARD });
    api.mockImplementation((async (path: string, init?: RequestInit) => {
        if (path.startsWith('/api/me/business-sections')) return { ok: true, biz_id: 'biz-1', can_edit: true, sections };
        if (path === '/api/dashboard/branches') return { ok: true, data: { branches: [{ id: 'br-1', name: 'Центр' }] }, branches: [{ id: 'br-1', name: 'Центр' }] };
        if (path.startsWith('/api/dashboard/gift-certificates')) {
            if (init?.method === 'POST') return post(path, JSON.parse(init.body as string));
            return path.includes('?') ? { ok: true, data: { items: [CARD], hasMore: false, owed: 500, active: 1, finished: 0 } } : { ok: true, data: CARD };
        }
        return { ok: true };
    }) as typeof apiRequest);
});

describe('«Подарочные сертификаты» of the owner', () => {
    it('shows what is owed and sells for an own sum, one key for a repeated press', async () => {
        let lost = true;
        post = () => {
            if (lost) { lost = false; throw new ApiError('Нет связи', 503, {}); }
            return { ok: true, data: { certificate: CARD } };
        };
        show();
        expect(await screen.findByTestId('certificates-owed', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('certificate-new'));
        fireEvent.press(await screen.findByText('Своя сумма'));
        expect(screen.getByTestId('certificate-sell').props.accessibilityState.disabled).toBe(true);
        fireEvent.changeText(screen.getByTestId('certificate-own-sum'), '2 500');
        fireEvent.changeText(screen.getByTestId('certificate-recipient'), ' Айгуль ');
        fireEvent.press(screen.getByText('Карта'));
        fireEvent.press(screen.getByTestId('certificate-sell'));
        await waitFor(() => expect(posts()).toHaveLength(1));
        await waitFor(() => expect(screen.getByTestId('certificate-sell').props.accessibilityState.disabled).toBe(false));
        fireEvent.press(screen.getByTestId('certificate-sell'));
        expect(await screen.findByText('Сертификат готов')).toBeTruthy();
        const [first, second] = posts();
        expect(first.body).toEqual({ amount: 2500, paymentMethod: 'card', branchId: null, recipientName: 'Айгуль', giverName: null });
        expect(second).toEqual(first);
    });

    it('sends the link, and opens the website for the picture', async () => {
        const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
        show();
        fireEvent.press(await screen.findByTestId('certificate-c-1', {}, { timeout: 5000 }));
        fireEvent.press(await screen.findByTestId('certificate-share'));
        expect(share.mock.calls[0][0]).toEqual({ message: expect.stringMatching(/2.?000 сом в «Айжан».*\/g\/7KQM2X9DVT4B$/) });
        fireEvent.press(screen.getByTestId('certificate-picture'));
        expect(openWebAsCurrentUser).toHaveBeenCalledWith('/dashboard/gift-certificates?code=7KQM2X9DVT4B');
    });

    it('refunds the remainder with a reason, and shows a refusal of the server', async () => {
        post = () => { throw new ApiError('Сертификат изменился. Посмотрите ещё раз.', 409, {}); };
        show();
        fireEvent.press(await screen.findByTestId('certificate-c-1', {}, { timeout: 5000 }));
        fireEvent.press(await screen.findByTestId('certificate-refund'));
        expect(screen.getByTestId('certificate-refund-confirm').props.accessibilityState.disabled).toBe(true);
        fireEvent.changeText(screen.getByTestId('certificate-reason'), 'Гость передумал');
        fireEvent.press(screen.getByTestId('certificate-refund-confirm'));
        expect(await screen.findByText('Сертификат изменился. Посмотрите ещё раз.')).toBeTruthy();
        expect(posts()).toEqual([expect.objectContaining({ path: '/c-1/cancel', body: { version: 3, reason: 'Гость передумал', expectedRefund: 500 } })]);
    });

    it('extends by a year, and replaces a lost one', async () => {
        show();
        fireEvent.press(await screen.findByTestId('certificate-c-1', {}, { timeout: 5000 }));
        fireEvent.press(await screen.findByTestId('certificate-extend'));
        fireEvent.press(screen.getByTestId('certificate-extend-confirm'));
        expect(await screen.findByText('Срок продлён. На картинке новая дата.')).toBeTruthy();
        fireEvent.press(await screen.findByTestId('certificate-reissue'));
        fireEvent.press(screen.getByTestId('certificate-reissue-confirm'));
        await waitFor(() => expect(posts().map(({ path, body }) => [path, body])).toEqual([
            ['/c-1/extend', { version: 3, validUntil: '2028-12-31' }], ['/c-1/reissue', { version: 3 }],
        ]));
    });

    it('switched off with money left: no sale, the sold ones work', async () => {
        sections = { gift_certificates: 'closing' };
        show();
        expect(await screen.findByText('Продажа сертификатов выключена', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('certificate-new')).toBeNull();
        expect(await screen.findByTestId('certificate-c-1')).toBeTruthy();
    });

    it('counts days by the calendar', () => {
        expect([addDays('2027-12-31', 1), addYear('2027-12-31'), addYear('2028-02-29')]).toEqual(['2028-01-01', '2028-12-31', '2029-02-28']);
    });
});

it('Finance: sold, spent and still owed; nothing when the section is off and there is no money', async () => {
    const zero = { count: 0, total: 0, cash: 0, card: 0, transfer: 0 };
    let report: Record<string, unknown> = { sales: { ...zero, count: 1, total: 2000, cash: 2000 }, refunds: zero, used: { count: 1, total: 1500 }, advanceRemaining: 500, advanceCertificates: 1, expiredUnused: 0 };
    const base = api.getMockImplementation() as typeof apiRequest;
    api.mockImplementation((async (path: string, init?: RequestInit) => path.startsWith('/api/dashboard/finance/certificates') ? { ok: true, data: report } : base(path, init)) as typeof apiRequest);
    const node = <FinanceCertificatesSection route={{ bizId: 'biz-1', bizName: 'Айжан', tz: null }} period="month" anchor="2027-01-15" branchId="all" />;
    const view = show(node);
    expect(await screen.findByTestId('certificates-advance')).toBeTruthy();
    expect(screen.queryByTestId('certificates-refunds')).toBeNull();
    expect(api).toHaveBeenCalledWith('/api/dashboard/finance/certificates?dateFrom=2027-01-01&dateTo=2027-01-31');
    view.unmount();
    sections = { gift_certificates: 'off' };
    report = { ...report, sales: zero, used: { count: 0, total: 0 }, advanceRemaining: 0 };
    show(node);
    await waitFor(() => expect(api.mock.calls.filter(([path]) => path.startsWith('/api/me/business-sections'))).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('finance-certificates')).toBeNull());
});
