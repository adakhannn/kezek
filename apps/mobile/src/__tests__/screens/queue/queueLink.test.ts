/**
 * Where a «queue_joined» push leads (docs/WALK_IN_QUEUE.md §7): the master's workspace, the reception, or
 * the booking when nothing else can be read.
 */
import { supabase } from '../../../lib/supabase';
import { resolveQueueLink } from '../../../screens/queue/QueueLinkScreen';

const ENTRY = '11111111-1111-4111-8111-111111111111';

describe('queue push target', () => {
    const from = supabase.from as jest.Mock;
    const table = (rows: Record<string, unknown>) => (name: string) => {
        const builder: Record<string, jest.Mock> = {};
        builder.select = jest.fn(() => builder);
        builder.eq = jest.fn(() => builder);
        builder.maybeSingle = jest.fn(async () => ({ data: rows[name] ?? null, error: null }));
        return builder;
    };

    test('the master of the ticket goes to the workspace, a manager to the reception, else the booking', async () => {
        from.mockImplementation(table({ bookings: { biz_id: 'biz', staff_id: 'st' }, staff: { id: 'st' } }));
        await expect(resolveQueueLink(ENTRY, 'user-1')).resolves.toEqual({ kind: 'staff' });
        from.mockImplementation(table({ bookings: { biz_id: 'biz', staff_id: 'st' }, businesses: { name: 'Low Fade', tz: 'Asia/Bishkek' } }));
        await expect(resolveQueueLink(ENTRY, 'user-1')).resolves.toEqual({ kind: 'reception', bizId: 'biz', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
        from.mockImplementation(table({}));
        await expect(resolveQueueLink(ENTRY, 'user-1')).resolves.toEqual({ kind: 'booking' });
        await expect(resolveQueueLink(ENTRY, null)).resolves.toEqual({ kind: 'booking' });
    });
});
