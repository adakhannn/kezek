/** @jest-environment jsdom */

import { fireEvent, render, screen } from '@testing-library/react';

import { SalonCover } from '@/components/ui/SalonCover';

describe('SalonCover', () => {
    it('shows the logo or monogram in the 16:9 frame when there is no cover', () => {
        render(<SalonCover name="Ару" coverUrl={null} logoUrl={null} />);
        const frame = screen.getByTestId('salon-cover');
        expect(frame.className).toContain('aspect-video');
        expect(screen.queryByTestId('salon-cover-image')).toBeNull();
        expect(screen.getByTestId('salon-logo').textContent).toBe('А');
    });

    it('lazy-loads the cover and drops the fallback once it has loaded', () => {
        render(<SalonCover name="Ару" coverUrl="https://example.test/cover.jpg" />);
        const image = screen.getByTestId('salon-cover-image');
        expect(image.getAttribute('loading')).toBe('lazy');
        expect(image.className).toContain('object-cover');
        expect(screen.getByTestId('salon-logo')).toBeTruthy();
        fireEvent.load(image);
        expect(screen.queryByTestId('salon-logo')).toBeNull();
    });

    it('falls back to the monogram when the cover fails', () => {
        render(<SalonCover name="Ару" coverUrl="https://example.test/broken.jpg" />);
        fireEvent.error(screen.getByTestId('salon-cover-image'));
        expect(screen.queryByTestId('salon-cover-image')).toBeNull();
        expect(screen.getByTestId('salon-logo')).toBeTruthy();
    });
});
