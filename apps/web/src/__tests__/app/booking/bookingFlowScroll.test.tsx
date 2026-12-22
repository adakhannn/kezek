/** @jest-environment jsdom */
import { render } from '@testing-library/react';

import { BookingFlowFrame } from '@/app/b/[slug]/flow/BookingFlowFrame';

const frame = (stepKey: number) => (
    <BookingFlowFrame title="Время" position={2} total={3} context="Салон" onBack={jest.fn()} onClose={jest.fn()} stepKey={stepKey} t={(key, fallback) => fallback ?? key}>
        <p>Шаг {stepKey}</p>
    </BookingFlowFrame>
);

// docs/BUGS.md B-042: «Проверка» opened below its summary, with the scroll of «Время».
test('every next step opens at its top; the first one keeps the scroll of the page', () => {
    const scrollTo = jest.fn();
    window.scrollTo = scrollTo as never;
    const { rerender } = render(frame(4));
    rerender(frame(4));
    expect(scrollTo).not.toHaveBeenCalled();
    rerender(frame(5));
    expect(scrollTo.mock.calls).toEqual([[{ top: 0, behavior: 'instant' }]]);
    rerender(frame(5));
    expect(scrollTo).toHaveBeenCalledTimes(1);
});
