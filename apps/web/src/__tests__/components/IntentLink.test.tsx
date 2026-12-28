/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import IntentLink from '@/components/ui/IntentLink';

jest.mock('next/link', () => ({
    __esModule: true,
    default: ({ prefetch, onNavigate: _onNavigate, children, ...rest }: { prefetch?: boolean | null; onNavigate?: unknown; children: React.ReactNode }) => (
        <a data-prefetch={String(prefetch)} {...rest}>{children}</a>
    ),
}));

const prefetch = () => screen.getByRole('link').getAttribute('data-prefetch');

test.each([
    ['the pointer', fireEvent.mouseEnter],
    ['a finger', fireEvent.touchStart],
    ['the keyboard', fireEvent.focus],
])('a visible link loads nothing; %s starts the default prefetch', (_name, reach) => {
    render(<IntentLink href="/pricing">Тарифы</IntentLink>);
    expect(prefetch()).toBe('false');
    reach(screen.getByRole('link'));
    expect(prefetch()).toBe('null');
});

test('an explicit prefetch and the handlers of the caller are kept', () => {
    const onMouseEnter = jest.fn();
    render(<IntentLink href="/pricing" prefetch onMouseEnter={onMouseEnter}>Тарифы</IntentLink>);
    fireEvent.mouseEnter(screen.getByRole('link'));
    expect(prefetch()).toBe('true');
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
});
