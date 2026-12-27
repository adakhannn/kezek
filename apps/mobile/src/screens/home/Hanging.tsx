import type { ReactNode } from 'react';
import { View } from 'react-native';

import { HOME, boardStyles } from './homeScreenStyles';

/** One sign of the board on the two ropes that all of them hang on (direction §5.1). `dimmed`: something newer is on its way. */
export function Hanging({ children, dimmed = false }: { children: ReactNode; dimmed?: boolean }) {
    return (
        <View style={[boardStyles.hanging, dimmed ? boardStyles.dimmed : null]}>
            <View pointerEvents="none" style={[boardStyles.rope, { left: HOME.ropeInset }]} />
            <View pointerEvents="none" style={[boardStyles.rope, { right: HOME.ropeInset }]} />
            {children}
        </View>
    );
}
