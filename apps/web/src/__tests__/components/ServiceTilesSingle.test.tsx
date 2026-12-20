/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { ServiceTiles } from '@/app/_components/home/ServiceTiles';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));

describe('ServiceTiles with one specialty (audit U24)', () => {
    test('one tile filters nothing: no row, unless it is the chosen one', () => {
        const { rerender } = render(<ServiceTiles slugs={['hair']} selected={null} onToggle={jest.fn()} />);
        expect(screen.queryByTestId('service-tiles')).toBeNull();
        rerender(<ServiceTiles slugs={['hair']} selected="hair" onToggle={jest.fn()} />);
        expect(screen.getByTestId('service-tiles')).toBeTruthy();
        rerender(<ServiceTiles slugs={['hair', 'nails']} selected={null} onToggle={jest.fn()} />);
        expect(screen.getByTestId('service-tiles')).toBeTruthy();
    });
});
