import { useCallback, useEffect, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';

/**
 * Reads again on coming back to a screen while `needed`: what is missing here (a branch, a service, a schedule) is added on another
 * screen, so the answer of the first visit is out of date.
 */
export function useRereadOnReturn(needed: boolean, reread: () => unknown) {
    const opened = useRef(false);
    const latest = useRef(needed);
    useEffect(() => {
        latest.current = needed;
    }, [needed]);
    useFocusEffect(useCallback(() => {
        if (opened.current && latest.current) void reread();
        opened.current = true;
    }, [reread]));
}
