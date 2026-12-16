/** @jest-environment jsdom */
/** W-001 (docs/AUDIENCE_SPLIT.md): the tint follows the chosen side; without a side nothing is tinted. */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { AudienceSwitch } from '@/app/_components/AudienceControls';
import { HomeView } from '@/app/_components/home/HomeView';
import { ru } from '@/app/_components/i18n/dictionaries';

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
    return { useLanguage: () => ({ locale: 'ru', t }) };
});

function home(audience: 'women' | 'men' | null, audienceAsked = true) {
    return (
        <HomeView
            salons={[]}
            catalogFailed={false}
            tiles={[]}
            specialty={null}
            q=""
            dayParam={null}
            audience={audience}
            signedIn={false}
            audienceAsked={audienceAsked}
            page={1}
            pages={1}
        />
    );
}

const tintOf = (testId: string) => screen.getByTestId(testId).getAttribute('data-audience-tint');

test.each(['women', 'men'] as const)('home: %s tints the header and the dropdown', (side) => {
    render(home(side));
    expect(tintOf('home-header')).toBe(side);
    expect(tintOf('audience-dropdown')).toBe(side);
});

test('home: not chosen yet and «Всем» keep the neutral look', () => {
    for (const asked of [false, true]) {
        const { container, unmount } = render(home(null, asked));
        expect(screen.getByTestId('home-header')).toBeTruthy();
        expect(container.querySelector('[data-audience-tint]')).toBeNull();
        unmount();
    }
});

test('home: the tint follows a new choice and «Всем» takes it off', async () => {
    const { container } = render(home('women'));
    const pick = async (key: 'men' | 'all') => {
        fireEvent.click(screen.getByTestId('audience-dropdown'));
        await act(async () => { fireEvent.click(screen.getByRole('radio', { name: ru[`audience.option.${key}`] })); });
    };
    await pick('men');
    expect(tintOf('home-header')).toBe('men');
    await pick('all');
    expect(container.querySelector('[data-audience-tint]')).toBeNull();
});

test('the switch: the side is tinted and still marked as pressed; no side is neutral', () => {
    const { rerender } = render(<AudienceSwitch value="men" onChange={jest.fn()} />);
    expect(tintOf('audience-switch')).toBe('men');
    expect(screen.getByRole('button', { name: ru['audience.option.men'] }).getAttribute('aria-pressed')).toBe('true');
    rerender(<AudienceSwitch value={null} onChange={jest.fn()} />);
    expect(tintOf('audience-switch')).toBeNull();
});
