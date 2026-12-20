/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import BookingStepLoading from '@/app/b/[slug]/booking/loading';
import SalonPageLoading from '@/app/b/[slug]/loading';
import { LinkPendingIndicator } from '@/components/ui/LinkPendingIndicator';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => (key === 'common.loading' ? 'Загрузка...' : key) }) }));
const linkStatus = jest.fn(() => ({ pending: false }));
jest.mock('next/link', () => ({ __esModule: true, default: () => null, useLinkStatus: () => linkStatus() }));

describe('salon loading states (audit U1)', () => {
    test('the salon page and the time step show a busy skeleton, not a bare «Загрузка...»', () => {
        const { unmount } = render(<SalonPageLoading />);
        expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
        expect(document.querySelectorAll('.kz-skeleton').length).toBeGreaterThan(5);
        unmount();
        render(<BookingStepLoading />);
        expect(screen.getByRole('status').textContent).toContain('Загрузка...');
        expect(document.querySelectorAll('.kz-skeleton').length).toBeGreaterThan(10);
    });

    test('a link shows a spinner only while its page loads', () => {
        const { rerender } = render(<LinkPendingIndicator />);
        expect(screen.queryByTestId('link-pending')).toBeNull();
        linkStatus.mockReturnValue({ pending: true });
        rerender(<LinkPendingIndicator />);
        expect(screen.getByTestId('link-pending')).toBeTruthy();
    });
});
