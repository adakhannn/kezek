import { useEffect, useState } from 'react';
import { useNavigation } from '@react-navigation/native';

type FocusSource = {
    isFocused?: () => boolean;
    addListener?: (event: 'focus' | 'blur', callback: () => void) => (() => void) | undefined;
};

/**
 * Whether the screen that renders this is the visible one. Polling screens (the live queue) stop asking the
 * server when another screen covers them; react-query's focusManager stops them while the app is in the
 * background (useAppStateQueryFocus). Without a navigator around it (a test) the screen counts as focused.
 */
export function useScreenFocused(): boolean {
    const navigation = useNavigation() as unknown as FocusSource | undefined;
    const [focused, setFocused] = useState(() => navigation?.isFocused?.() ?? true);

    useEffect(() => {
        if (!navigation?.addListener) return undefined;
        const offFocus = navigation.addListener('focus', () => setFocused(true));
        const offBlur = navigation.addListener('blur', () => setFocused(false));
        setFocused(navigation.isFocused?.() ?? true);
        return () => {
            offFocus?.();
            offBlur?.();
        };
    }, [navigation]);

    return focused;
}
