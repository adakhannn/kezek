/**
 * «Живая очередь» in the business settings (docs/WALK_IN_QUEUE.md §6): saved through
 * POST /api/dashboard/contact-settings `walkInQueue`, limits inside the database bounds.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import WalkInQueueSettingsForm, { parseLimit } from '../../../screens/queue/WalkInQueueSettingsForm';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));

const api = jest.mocked(apiRequest);
const WAIT = { timeout: 5000 };

function renderWith(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

beforeEach(() => {
    api.mockReset();
});

test('limits are whole numbers inside the database bounds', () => {
    expect(parseLimit('5', 'maxWaiting')).toBe(5);
    expect(parseLimit('21', 'maxWaiting')).toBeNull();
    expect(parseLimit('14', 'maxWaitMin')).toBeNull();
    expect(parseLimit('2.5', 'callTimeoutMin')).toBeNull();
    expect(parseLimit(' 30 ', 'callTimeoutMin')).toBe(30);
});

describe('the business setting', () => {
    test('saves the mode, limits, radius and shift rule through contact-settings', async () => {
        api.mockResolvedValue({ ok: true, data: {} } as never);
        renderWith(<WalkInQueueSettingsForm bizId="biz" initial={{
            mode: 'off', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true,
        }} />);
        expect(screen.queryByTestId('queue-settings-maxWaiting')).toBeNull();
        fireEvent.press(screen.getByTestId('queue-settings-mode-clients'));
        fireEvent.changeText(screen.getByTestId('queue-settings-maxWaiting'), '7');
        fireEvent.press(screen.getByTestId('queue-settings-radius-off'));
        fireEvent.press(screen.getByTestId('queue-settings-save'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/contact-settings', {
            method: 'POST',
            body: JSON.stringify({ walkInQueue: { mode: 'clients', maxWaiting: 7, maxWaitMin: 120, callTimeoutMin: 5, joinRadiusM: null, requiresShift: true } }),
        }));
        expect(await screen.findByText('Настройки очереди сохранены', undefined, WAIT)).toBeTruthy();
    });

    test('the owner can read how the queue works together with bookings by time', () => {
        renderWith(<WalkInQueueSettingsForm bizId="biz" initial={{
            mode: 'off', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true,
        }} />);
        expect(screen.queryByTestId('queue-settings-together-lines')).toBeNull();
        fireEvent.press(screen.getByTestId('queue-settings-together'));
        expect(screen.getByText('• Очередь занимает только свободное время между записями. Записанного клиента она не двигает.')).toBeTruthy();
        fireEvent.press(screen.getByTestId('queue-settings-together'));
        expect(screen.queryByTestId('queue-settings-together-lines')).toBeNull();
    });

    test('a value outside the bounds stays under its field and nothing is sent', async () => {
        renderWith(<WalkInQueueSettingsForm bizId="biz" initial={{
            mode: 'staff', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true,
        }} />);
        fireEvent.changeText(screen.getByTestId('queue-settings-callTimeoutMin'), '45');
        fireEvent.press(screen.getByTestId('queue-settings-save'));
        expect(await screen.findByText('От 1 до 30', undefined, WAIT)).toBeTruthy();
        expect(api.mock.calls.filter(([path]) => path === '/dashboard/contact-settings')).toEqual([]);
    });
});
