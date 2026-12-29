/** @jest-environment jsdom */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

import { useServiceStaff } from '@/app/b/[slug]/hooks/useBookingData';
import { supabase } from '@/lib/supabaseClient';

jest.mock('@/lib/supabaseClient', () => ({ supabase: { from: jest.fn() } }));

const from = supabase.from as unknown as jest.Mock;

function open(staff: Parameters<typeof useServiceStaff>[1]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    return renderHook(() => useServiceStaff('biz-1', staff), { wrapper });
}

describe('useServiceStaff (B-109)', () => {
    beforeEach(() => from.mockReset());

    it('knows who does what from the first paint when the page brought it, and asks nothing', () => {
        const { result } = open([{ id: 'st-2', service_ids: ['s-1', 's-2'] }, { id: 'st-1', service_ids: [] }]);
        expect(result.current.data).toEqual([
            { service_id: 's-1', staff_id: 'st-2', is_active: true },
            { service_id: 's-2', staff_id: 'st-2', is_active: true },
        ]);
        expect(result.current.isLoading).toBe(false);
        expect(from).not.toHaveBeenCalled();
    });

    it('asks when the page did not bring it', async () => {
        const rows = [{ service_id: 's-1', staff_id: 'st-1', is_active: true }];
        const chain = { select: () => chain, eq: () => chain, in: jest.fn(async () => ({ data: rows, error: null })) };
        from.mockReturnValue(chain);
        const { result } = open([{ id: 'st-2' }, { id: 'st-1', service_ids: ['s-1'] }]);
        expect(result.current.data).toBeUndefined();
        await waitFor(() => expect(result.current.data).toEqual(rows));
        expect(chain.in).toHaveBeenCalledWith('staff_id', ['st-1', 'st-2']);
    });
});
