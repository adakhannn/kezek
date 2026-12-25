import { useQuery } from '@tanstack/react-query';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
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
        // A service or a master added a minute ago is offered at once: what was read before is shown while it is read again.
        staleTime: 0,
    });
    const { data, refetch } = options;
    // Without a branch, a service or a master there is nothing to choose in «Новая запись».
    const canBook = Boolean(data && data.branches.length > 0 && data.services.length > 0 && data.staff.length > 0);
    // The screen stays open under the one where a service or a master is added.
    useRereadOnReturn(Boolean(data), refetch);
    // Two masters with one name get a second line (branch, or contact) in every picker.
    const staffNotes = useStaffNamesakeNotes(params.bizId, options.data?.staff ?? NO_STAFF, options.data?.branches ?? NO_BRANCHES);
    return { business, options, canBook, staffNotes, timezone: resolveBusinessTimeZone(params.tz) };
}
