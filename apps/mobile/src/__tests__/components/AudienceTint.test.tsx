/** W-001 (docs/AUDIENCE_SPLIT.md): the tint follows the chosen side; without a side nothing is tinted. */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AUDIENCE_TINTS } from '@shared-client/audienceTint';
import type { ClientAudience } from '@shared-client/audience';

import { AudienceSwitch } from '../../components/AudienceControls';
import { colors } from '../../constants/colors';

let mockAudience: ClientAudience | null = null;
const mockChoose = jest.fn();
jest.mock('../../contexts/AudienceContext', () => ({
    useAudience: () => ({ audience: mockAudience, choose: mockChoose, saveFailed: false, ready: true }),
}));

const styleOf = (testID: string) => {
    const { style } = screen.getByTestId(testID, { includeHiddenElements: true }).props;
    return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
};

beforeEach(() => {
    mockAudience = null;
});

test('the app uses the shared dark tints', () => {
    expect(colors.audience).toEqual(AUDIENCE_TINTS.dark);
});

test.each(['women', 'men'] as const)('%s: the switch, with the chosen segment ringed and marked as selected', (side) => {
    mockAudience = side;
    render(<AudienceSwitch testID="switch" />);
    expect(styleOf('switch')).toMatchObject({ backgroundColor: colors.audience[side].tint, borderColor: colors.audience[side].edge });
    expect(styleOf(`switch-${side}`)).toMatchObject({ backgroundColor: colors.surface.canvas, borderColor: colors.audience[side].edge });
    expect(screen.getByTestId(`switch-${side}`).props.accessibilityState).toMatchObject({ selected: true });
    expect(styleOf(`switch-${side === 'men' ? 'women' : 'men'}`).borderColor).toBe('transparent');
});

test('without a side it is «Всем», which keeps the neutral look', () => {
    render(<AudienceSwitch testID="switch" />);
    expect(screen.getByRole('tab', { name: 'Всем' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(styleOf('switch')).toMatchObject({ backgroundColor: colors.surface.card, borderColor: colors.border.subtle });
});

test('«Всем» takes the chosen side away', () => {
    mockAudience = 'men';
    render(<AudienceSwitch testID="switch" />);
    fireEvent.press(screen.getByText('Всем'));
    expect(mockChoose).toHaveBeenCalledWith(null);
});
