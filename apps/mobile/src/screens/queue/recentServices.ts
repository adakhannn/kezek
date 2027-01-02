import { supabase } from '../../lib/supabase';

/** One service id for every recent visit of this master: what they do most often comes first in «Принять клиента». */
export async function fetchRecentServiceIds(staffId: string): Promise<(string | null)[]> {
    const { data, error } = await supabase.from('bookings').select('service_id').eq('staff_id', staffId).in('status', ['confirmed', 'paid'])
        .lte('start_at', new Date().toISOString()).order('start_at', { ascending: false }).limit(100);
    if (error) throw error;
    return ((data ?? []) as { service_id: string | null }[]).map((row) => row.service_id);
}
