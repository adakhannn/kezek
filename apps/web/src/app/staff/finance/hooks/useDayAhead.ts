import { formatInTimeZone } from 'date-fns-tz';
import { useCallback } from 'react';

import { useSelectedStaffId } from '../../staffSelectionContext';
import { readDayAhead } from '../services/dayAhead';

/** Who is still ahead of the master, asked before the shift is closed. Only the shift of today has clients still ahead. */
export function useDayAhead(staffId: string | undefined, calendarDate: string | undefined, timezone: string) {
    const selectedStaffId = useSelectedStaffId();
    return useCallback(
        () => (!calendarDate || calendarDate === formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd') ? readDayAhead(staffId, selectedStaffId) : null),
        [calendarDate, timezone, staffId, selectedStaffId],
    );
}
