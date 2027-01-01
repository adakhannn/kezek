import { useQuery } from '@tanstack/react-query';

import type { StaffQrLink } from '../components/StaffQr';
import { apiRequest } from '../lib/api';
import { STAFF_ID_HEADER } from '../lib/staffSelectionStorage';

/** GET /api/staff/qr: the master's own booking link. A server that cannot say it takes the row away, never the screen. */
export function useOwnQr(staffId: string | undefined) {
    return useQuery({
        queryKey: ['staff-qr', staffId],
        queryFn: async () => {
            const response = await apiRequest<{ ok?: boolean; data?: { qr?: StaffQrLink | null } }>('/api/staff/qr', { headers: { [STAFF_ID_HEADER]: staffId as string } });
            return response?.data?.qr ?? null;
        },
        enabled: !!staffId,
        retry: false,
    }).data;
}
