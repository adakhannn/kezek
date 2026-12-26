import React from 'react';
import { Share } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';
import { apiRequest } from '../../../lib/api';
import { useLaunchGuide } from '../../../screens/manage/overview/launchNav';
import { fetchOverview, isLaunching, launchTold } from '../../../screens/manage/overview/overviewData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const route = { bizId: 'biz-1', bizName: 'Low Fade', tz: null };
const LINK = 'https://kezek.vercel.app/b/low-fade/booking';
const navigate = jest.fn();
const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });

const answer = (launchChecklist: ReturnType<typeof launchChecklistFixture>) => ({
    ok: true, data: { bookingsToday: 0, bizName: 'Low Fade', bookingLink: LINK, needOnboarding: !launchChecklist.ready, launchChecklist },
});
const guide = () => renderHook(() => useLaunchGuide({ navigate }, route), {
    wrapper: ({ children }) => <QueryClientProvider client={createTestQueryClient()}>{children}</QueryClientProvider>,
}).result.current;
/** The home of a business that cannot be booked was read. */
const launching = async () => {
    api.mockResolvedValueOnce(answer(launchChecklistFixture()));
    await fetchOverview('biz-1');
    api.mockClear();
};

beforeEach(() => {
    jest.clearAllMocks();
    launchTold('biz-1');
});

test('a business that takes bookings is left alone: nothing is even read', async () => {
    await act(guide());
    expect(api).not.toHaveBeenCalled();
    expect(mockConfirm).not.toHaveBeenCalled();
});

test('a step is saved: the next one is offered and opened', async () => {
    await launching();
    api.mockResolvedValueOnce(answer(launchChecklistFixture(['branch'])));
    mockConfirm.mockResolvedValueOnce(true);
    await act(guide());
    expect(mockConfirm).toHaveBeenCalledWith({
        title: 'Готово. Следующий шаг: Услуги', message: 'Добавьте хотя бы одну услугу с ценой и длительностью.', confirmLabel: 'Добавить услугу', cancelLabel: 'Позже',
    });
    expect(navigate).toHaveBeenCalledWith('ManageServiceEdit', route);
    expect(isLaunching('biz-1')).toBe(true);
});

test('the last step is saved: clients can book, the link is offered, and that is told once', async () => {
    await launching();
    api.mockResolvedValue(answer(launchChecklistFixture(ALL_LAUNCH_STEPS)));
    mockConfirm.mockResolvedValue(true);
    const say = guide();
    await act(say);
    expect(mockConfirm).toHaveBeenCalledWith({
        title: 'Готово! Клиенты могут записаться', message: 'Осталось отправить им ссылку.', confirmLabel: 'Отправить ссылку', cancelLabel: 'Позже',
    });
    expect(share).toHaveBeenCalledWith({ message: `Запишитесь онлайн в Low Fade: ${LINK}`, url: LINK });
    await act(say);
    expect(mockConfirm).toHaveBeenCalledTimes(1);
});

test('«Позже» and an unreadable answer change nothing', async () => {
    await launching();
    api.mockResolvedValueOnce(answer(launchChecklistFixture(['branch'])));
    mockConfirm.mockResolvedValueOnce(false);
    await act(guide());
    expect(navigate).not.toHaveBeenCalled();
    api.mockRejectedValueOnce(new Error('offline'));
    await act(guide());
    expect(mockConfirm).toHaveBeenCalledTimes(1);
});
