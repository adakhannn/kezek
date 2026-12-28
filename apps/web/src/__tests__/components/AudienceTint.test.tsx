/** @jest-environment jsdom */
/** W-001 (docs/AUDIENCE_SPLIT.md): the tint follows the chosen side; without a side nothing is tinted. The home page has none (HomeAudience). */
import { fireEvent, render, screen } from '@testing-library/react';

import { AudienceSwitch } from '@/app/_components/AudienceControls';
import { ru } from '@/app/_components/i18n/dictionaries';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key }) };
});

const tintOf = (testId: string) => screen.getByTestId(testId).getAttribute('data-audience-tint');

test('the switch: the side is tinted and still marked as pressed; no side is neutral', () => {
    const { rerender } = render(<AudienceSwitch value="men" onChange={jest.fn()} />);
    expect(tintOf('audience-switch')).toBe('men');
    expect(screen.getByRole('button', { name: ru['audience.option.men'] }).getAttribute('aria-pressed')).toBe('true');
    rerender(<AudienceSwitch value={null} onChange={jest.fn()} />);
    expect(tintOf('audience-switch')).toBeNull();
    expect(screen.getByRole('button', { name: ru['audience.option.all'] }).getAttribute('aria-pressed')).toBe('true');
});

test('«Всем» takes the chosen side away; the chosen one again changes nothing', () => {
    const onChange = jest.fn();
    render(<AudienceSwitch value="men" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: ru['audience.option.men'] }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ru['audience.option.all'] }));
    expect(onChange).toHaveBeenCalledWith(null);
});
