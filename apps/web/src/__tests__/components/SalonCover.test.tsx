/** @jest-environment jsdom */

import { fireEvent, render, screen } from '@testing-library/react';

import { SalonCover } from '@/components/ui/SalonCover';

describe('SalonCover', () => {
    it('renders no box when the salon has no cover', () => {
        const { container } = render(<SalonCover coverUrl={null} />);
        expect(container.firstChild).toBeNull();
    });

    it('lazy-loads the cover in a 16:9 object-cover frame and fades it in', () => {
        render(<SalonCover coverUrl="https://example.test/cover.jpg" />);
        expect(screen.getByTestId('salon-cover').className).toContain('aspect-video');
        const image = screen.getByTestId('salon-cover-image');
        expect(image.getAttribute('loading')).toBe('lazy');
        expect(image.className).toContain('object-cover');
        expect(image.className).toContain('opacity-0');
        fireEvent.load(image);
        expect(image.className).toContain('opacity-100');
    });

    it('loads eagerly when asked (the first card, the salon page hero)', () => {
        render(<SalonCover coverUrl="https://example.test/cover.jpg" eager />);
        expect(screen.getByTestId('salon-cover-image').getAttribute('loading')).toBe('eager');
    });

    it('disappears when the cover fails to load', () => {
        render(<SalonCover coverUrl="https://example.test/broken.jpg" />);
        fireEvent.error(screen.getByTestId('salon-cover-image'));
        expect(screen.queryByTestId('salon-cover')).toBeNull();
    });
});
