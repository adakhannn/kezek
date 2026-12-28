/** @jest-environment jsdom */
import { createEvent, fireEvent, render, screen } from '@testing-library/react';

import IntentLink from '@/components/ui/IntentLink';

jest.mock('next/link', () => ({
    __esModule: true,
    default: ({ prefetch, onNavigate: _onNavigate, children, ...rest }: { prefetch?: boolean | null; onNavigate?: unknown; children: React.ReactNode }) => (
        <a data-prefetch={String(prefetch)} {...rest}>{children}</a>
    ),
}));

const prefetch = () => screen.getByRole('link').getAttribute('data-prefetch');

/** React makes onPointerEnter of pointerover; jsdom has no PointerEvent, so what points is written into the event. */
function pointerEnter(link: HTMLElement, pointerType: 'mouse' | 'pen' | 'touch') {
    const event = createEvent.pointerOver(link);
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    fireEvent(link, event);
}

test.each<[string, (link: HTMLElement) => void]>([
    ['the mouse', (link) => pointerEnter(link, 'mouse')],
    ['the pen', (link) => pointerEnter(link, 'pen')],
    ['the keyboard', (link) => { fireEvent.focus(link); }],
])('a visible link loads nothing; %s starts the default prefetch', (_name, reach) => {
    render(<IntentLink href="/pricing">Тарифы</IntentLink>);
    expect(prefetch()).toBe('false');
    reach(screen.getByRole('link'));
    expect(prefetch()).toBe('null');
});

test('a finger loads nothing before the press: not the touch, not the mouse and the focus that the browser plays after it (B-102)', () => {
    render(<IntentLink href="/pricing">Тарифы</IntentLink>);
    const link = screen.getByRole('link');
    pointerEnter(link, 'touch');
    fireEvent.touchStart(link);
    fireEvent.touchEnd(link);
    fireEvent.mouseEnter(link);
    fireEvent.mouseDown(link);
    fireEvent.focus(link);
    expect(prefetch()).toBe('false');
});

test('an explicit prefetch and the handlers of the caller are kept', () => {
    const onPointerEnter = jest.fn();
    const onMouseEnter = jest.fn();
    const onFocus = jest.fn();
    render(<IntentLink href="/pricing" prefetch onPointerEnter={onPointerEnter} onMouseEnter={onMouseEnter} onFocus={onFocus}>Тарифы</IntentLink>);
    const link = screen.getByRole('link');
    pointerEnter(link, 'mouse');
    fireEvent.mouseEnter(link);
    fireEvent.focus(link);
    expect(prefetch()).toBe('true');
    expect([onPointerEnter, onMouseEnter, onFocus].map((handler) => handler.mock.calls.length)).toEqual([1, 1, 1]);
});
