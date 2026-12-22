import { useQuery } from '@tanstack/react-query';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import type { ManageRouteParams } from '../manageMenu';
import { useCurrentBusinessReady } from '../opsKit/format';
import { fetchBookingOptions, type BranchOption, type StaffOption } from './bookingsData';
import { useStaffNamesakeNotes } from './staffNames';

const NO_STAFF: StaffOption[] = [];
const NO_BRANCHES: BranchOption[] = [];

/** What «Записи» and «Новая запись» both need: the current business, its branches, masters and services. */
export function useBookingsWorkspace(params: ManageRouteParams) {
    const business = useCurrentBusinessReady(params.bizId);
    const options = useQuery({
        queryKey: ['manage-booking-options', params.bizId],
        queryFn: () => fetchBookingOptions(params.bizId),
        enabled: business.ready,
    });
    // Two masters with one name get a second line (branch, or contact) in every picker.
    const staffNotes = useStaffNamesakeNotes(params.bizId, options.data?.staff ?? NO_STAFF, options.data?.branches ?? NO_BRANCHES);
    return { business, options, staffNotes, timezone: resolveBusinessTimeZone(params.tz) };
}
