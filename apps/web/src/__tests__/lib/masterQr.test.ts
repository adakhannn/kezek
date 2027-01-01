import { masterQrForApp } from '@/lib/masterQr';
import { loadShare } from '@/lib/shareTargets';

jest.mock('@/lib/log', () => ({ logError: jest.fn() }));
jest.mock('@/lib/shareTargets', () => ({ loadShare: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => 'service' }));

const TARGET = { kind: 'master', id: 'staff-1', url: 'https://kelchi.kg/b/a?staff=1', words: { name: 'Бакыт', place: 'Ак-Буура', address: 'kelchi.kg/b/a' }, branch: null };

it('gives the app the link, the name and the place, and nothing else', async () => {
    jest.mocked(loadShare).mockResolvedValue({ bookable: true, targets: [TARGET], waiting: [], overPlan: [] } as never);
    expect(await masterQrForApp('biz-1', 'staff-1')).toEqual({ url: TARGET.url, name: 'Бакыт', place: 'Ак-Буура' });
    expect(loadShare).toHaveBeenCalledWith('service', 'biz-1', { staffId: 'staff-1' });
});

it.each([{ bookable: false, targets: [TARGET] }, { bookable: true, targets: [] }, null])('null when nobody can be booked by it', async (share) => {
    jest.mocked(loadShare).mockResolvedValue(share as never);
    expect(await masterQrForApp('biz-1', 'staff-1')).toBeNull();
});

it('null when it was not read', async () => {
    jest.mocked(loadShare).mockRejectedValue(new Error('offline'));
    expect(await masterQrForApp('biz-1', 'staff-1')).toBeNull();
});
