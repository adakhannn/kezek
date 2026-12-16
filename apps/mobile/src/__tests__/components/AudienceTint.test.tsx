/** W-001 (docs/AUDIENCE_SPLIT.md): the tint follows the chosen side; without a side nothing is tinted. */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { AUDIENCE_TINTS } from '@shared-client/audienceTint';
import type { ClientAudience } from '@shared-client/audience';

import { AudienceSwitch } from '../../components/AudienceControls';
import { colors } from '../../constants/colors';
import { HomeScreenHeader } from '../../screens/home/HomeScreenHeader';

let mockAudience: ClientAudience | null = null;
let mockAnswered = true;
jest.mock('../../contexts/AudienceContext', () => ({
    useAudience: () => ({ audience: mockAudience, answered: mockAnswered, choose: jest.fn(), saveFailed: false, ready: true }),
}));

const styleOf = (testID: string) => {
    const { style } = screen.getByTestId(testID, { includeHiddenElements: true }).props;
    return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
};

beforeEach(() => {
    mockAudience = null;
    mockAnswered = true;
});

test('the app uses the shared dark tints', () => {
    expect(colors.audience).toEqual(AUDIENCE_TINTS.dark);
});

test.each(['women', 'men'] as const)('%s: the home header and its dropdown', (side) => {
    mockAudience = side;
    render(<HomeScreenHeader showOfflineBanner={false} />);
    // Out of the layout: choosing a side moves nothing.
    expect(styleOf('home-header-tint')).toMatchObject({ position: 'absolute', backgroundColor: colors.audience[side].tint });
    expect(styleOf('home-audience')).toMatchObject({ backgroundColor: colors.surface.card, borderColor: colors.audience[side].edge, borderWidth: 1 });
});

test.each(['women', 'men'] as const)('%s: the switch, with the chosen segment ringed and marked as selected', (side) => {
    mockAudience = side;
    render(<AudienceSwitch testID="switch" />);
    expect(styleOf('switch')).toMatchObject({ backgroundColor: colors.audience[side].tint, borderColor: colors.audience[side].edge });
    expect(styleOf(`switch-${side}`)).toMatchObject({ backgroundColor: colors.surface.canvas, borderColor: colors.audience[side].edge });
    expect(screen.getByTestId(`switch-${side}`).props.accessibilityState).toMatchObject({ selected: true });
    expect(styleOf(`switch-${side === 'men' ? 'women' : 'men'}`).borderColor).toBe('transparent');
});

test('not chosen yet and «Всем» keep the neutral look', () => {
    const view = render(<HomeScreenHeader showOfflineBanner={false} />);
    expect(screen.queryByTestId('home-header-tint', { includeHiddenElements: true })).toBeNull();
    expect(styleOf('home-audience').borderColor).toBe('transparent');
    expect(styleOf('home-audience').backgroundColor).toBeUndefined();

    mockAnswered = false;
    view.rerender(<HomeScreenHeader showOfflineBanner={false} />);
    expect(screen.queryByTestId('home-header-tint', { includeHiddenElements: true })).toBeNull();

    view.unmount();
    render(<AudienceSwitch testID="switch" />);
    expect(styleOf('switch')).toMatchObject({ backgroundColor: colors.surface.card, borderColor: colors.border.subtle });
});
