import { useCallback, useEffect, useRef } from 'react';

import { motion } from '../../constants/motion';

/**
 * A single-choice step moves on by itself (client design §4.4): the tap selects, the check shows
 * for 180 ms, then `go` runs. A second tap in that window replaces the pending move, and nothing
 * runs once the step is unmounted.
 */
export function useAutoAdvance() {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const cancel = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    }, []);

    useEffect(() => cancel, [cancel]);

    return useCallback((go: () => void) => {
        cancel();
        timer.current = setTimeout(() => {
            timer.current = null;
            go();
        }, motion.autoAdvance.delay);
    }, [cancel]);
}
