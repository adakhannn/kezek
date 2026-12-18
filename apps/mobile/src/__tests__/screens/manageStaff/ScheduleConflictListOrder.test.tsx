import React from 'react';
import { render, screen } from '@testing-library/react-native';

import ScheduleConflictList from '../../../screens/manageStaff/ScheduleConflictList';

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

/** Test ids in the order they are rendered. */
function testIdsInOrder(node: unknown, out: string[] = []): string[] {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
        node.forEach((child) => testIdsInOrder(child, out));
        return out;
    }
    const element = node as { props?: { testID?: string }; children?: unknown };
    if (element.props?.testID && !out.includes(element.props.testID)) out.push(element.props.testID);
    return testIdsInOrder(element.children, out);
}

test('«Закрыть и решить позже» stands above a long list, so a phone shows it without scrolling (schedule step 6)', () => {
    const bookings = Array.from({ length: 20 }, (_, index) => ({
        id: `k${index}`, start_at: '2099-01-10T05:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: null, services: [],
    }));
    const view = render(<ScheduleConflictList bizId="biz" conflicts={{ bookings, total: 20 }} onCloseLater={jest.fn()} />);
    expect(screen.getByTestId('schedule-close-later')).toBeTruthy();
    const order = testIdsInOrder(view.toJSON());
    expect(order.indexOf('schedule-close-later')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('schedule-close-later')).toBeLessThan(order.indexOf('schedule-conflict-k0'));
});
