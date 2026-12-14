/**
 * The draft cards of both AI chats re-render on their own when a draft runs out (a timeout on «Помощник»'s card, a
 * 15-second tick on the client card). Neither timer may outlive the card: an unmounted screen leaves no pending timer
 * (otherwise Jest reports a worker that failed to exit, and the app keeps waking up for a card nobody sees).
 */
import React from 'react';
import { render } from '@testing-library/react-native';

import type { DraftSummary } from '../../../lib/assistant/sse';
import { ClientDraftCardView } from '../../../screens/business/chat/ClientBookingChat';
import { AssistantDraftCard } from '../../../screens/manage/assistant/AssistantDraftCard';

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: {} }),
}));

const SUMMARY: DraftSummary = {
    client: { name: 'Айгуль Б.', new: false },
    services: [{ name: 'Стрижка', duration_min: 60 }],
    staff_name: 'Азамат',
    branch_name: 'Центр',
    multi_branch: false,
    start_at: '2030-12-19T08:00:00Z',
    end_at: '2030-12-19T09:00:00Z',
    tz: 'Asia/Bishkek',
    price_from: 800,
    price_to: 800,
    currency: 'som',
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('«Помощник»\'s card: the expiry timer is set while proposed and cleared on unmount', () => {
    const view = render(
        <AssistantDraftCard
            draft={{ id: 'd-1', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }}
            onConfirm={jest.fn()}
            onCancel={jest.fn()}
            onAskOther={jest.fn()}
            onOpenBooking={jest.fn()}
            bizName="Low Fade"
        />,
    );
    expect(jest.getTimerCount()).toBe(1);
    expect(view.getByTestId('assistant-draft-business').props.children).toBe('Бизнес: Low Fade');
    view.unmount();
    expect(jest.getTimerCount()).toBe(0);
});

test('the client card: the 15-second tick is cleared on unmount', () => {
    const view = render(
        <ClientDraftCardView
            draft={{ id: 'd-2', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY, status: 'proposed' }}
            onConfirm={jest.fn()}
            onChange={jest.fn()}
            onOpen={jest.fn()}
        />,
    );
    expect(jest.getTimerCount()).toBe(1);
    view.unmount();
    expect(jest.getTimerCount()).toBe(0);
});
