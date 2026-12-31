/** @jest-environment node */
import { Writable } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';

import { MasterQr } from '@/components/share/MasterQr';
import { ShowQr } from '@/components/share/ShowQr';
import { logError } from '@/lib/log';
import { loadShare } from '@/lib/shareTargets';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));
jest.mock('@/lib/shareTargets', () => ({ loadShare: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => 'service' }));
jest.mock('@/components/share/ShowQr', () => ({ ShowQr: jest.fn(({ target }) => <i>{target ? `code:${target.id}` : 'wait'}</i>) }));

const TARGET = { kind: 'master', id: 'staff-1' };
const page = () => new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const out = new Writable({ write: (chunk, _encoding, done) => { chunks.push(Buffer.from(chunk)); done(); }, final: (done) => { resolve(Buffer.concat(chunks).toString()); done(); } });
    const stream = renderToPipeableStream(<MasterQr bizId="biz-1" staffId="staff-1" own />, { onAllReady: () => stream.pipe(out), onError: reject });
});

beforeEach(() => { jest.clearAllMocks(); });

it('reads the link of this master alone and hands it to the button', async () => {
    jest.mocked(loadShare).mockResolvedValue({ bookable: true, targets: [TARGET], waiting: [], overPlan: [] } as never);
    expect(await page()).toContain('code:staff-1');
    expect(loadShare).toHaveBeenCalledWith('service', 'biz-1', { staffId: 'staff-1' });
    expect(jest.mocked(ShowQr).mock.lastCall?.[0]).toEqual({ target: TARGET, own: true });
});

it.each([
    ['nobody can book this master yet', { bookable: true, targets: [], waiting: ['Айгуль'], overPlan: [] }],
    ['nobody can book the whole place yet', { bookable: false, targets: [TARGET], waiting: [], overPlan: [] }],
    ['the link was not read', null],
])('%s: no button that leads to nothing', async (_why, share) => {
    jest.mocked(loadShare).mockResolvedValue(share as never);
    expect(await page()).not.toContain('code:');
});

it('a reading that throws takes the button away, not the page the master works on', async () => {
    jest.mocked(loadShare).mockRejectedValue(new Error('offline'));
    expect(await page()).not.toContain('code:');
    expect(logError).toHaveBeenCalledWith('MasterQr', 'The link of the master was not read', expect.objectContaining({ bizId: 'biz-1', staffId: 'staff-1' }));
});
