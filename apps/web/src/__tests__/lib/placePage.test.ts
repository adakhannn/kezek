/** @jest-environment node */
/** The page of a place that waits for nobody (W-009): what it begins with and what it waits for. */
import { openPlacePage } from '@/lib/placePage';
import { loadBranchDays } from '@/lib/publicBranchHours';
import { publicBusinessPageAtHand, type PublicBusinessPageData } from '@/lib/publicBusinessPageData';

jest.mock('@/lib/publicBranchHours', () => ({ loadBranchDays: jest.fn() }));
jest.mock('@/lib/publicBusinessPageData', () => ({ publicBusinessPageAtHand: jest.fn() }));

const NO_LINK = { branch: null, staff: null, services: [] };
const place = (changes: Record<string, unknown> = {}) => ({
    biz: { id: 'biz-1', tz: 'Asia/Bishkek' },
    branches: [{ id: 'branch-aaaaaaaa' }],
    services: [{ id: 'service-aaaaaaaa' }],
    staff: [{ id: 'master-aaaaaaaa' }],
    promotions: [],
    bookable: true,
    ...changes,
}) as never as PublicBusinessPageData;
const LAST = place();
const daysOf = (...ids: string[]) => ({ hours: Object.fromEntries(ids.map((id) => [id, { 1: [{ start: '09:00', end: '20:00' }] }])), closures: {} });

const passes = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** The page is asked for; `kept` is what was known `hoursAgo`. */
async function open(kept: PublicBusinessPageData | null, { hoursAgo = 3, link = NO_LINK as Parameters<typeof openPlacePage>[1] } = {}) {
    let come!: (data: PublicBusinessPageData | null) => void;
    let fail!: (error: Error) => void;
    const now = new Promise<PublicBusinessPageData | null>((resolve, reject) => { come = resolve; fail = reject; });
    jest.mocked(publicBusinessPageAtHand).mockReturnValue({
        kept: Promise.resolve(kept && { readAt: Date.now() - hoursAgo * 3_600_000, answer: kept }),
        now,
    });
    const shown = jest.fn();
    const failed = jest.fn();
    void openPlacePage('salon', link).then(shown, failed);
    await passes(0);
    return { shown, failed, come, fail };
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date('2026-12-31T06:00:00Z') });
    jest.mocked(loadBranchDays).mockImplementation(async (_biz, ids) => daysOf(...ids));
});
afterEach(() => jest.useRealTimers());

it('an answer that comes soon is the whole page: nobody sees the one of last time', async () => {
    const { shown, come } = await open(LAST);
    await passes(150);
    expect(shown).not.toHaveBeenCalled();
    const present = place({ promotions: [{ id: 'new' }] });
    come(present);
    await passes(0);
    expect(shown).toHaveBeenCalledWith({ present: { data: present, ...daysOf('branch-aaaaaaaa') }, last: null });
});

it('after a quiet while it begins with what was known, and the present answer follows with the days asked for beside it', async () => {
    const { shown, come } = await open(LAST);
    expect(loadBranchDays).toHaveBeenCalledTimes(1);
    await passes(199);
    expect(shown).not.toHaveBeenCalled();
    await passes(1);
    expect(shown).toHaveBeenCalledWith({ present: expect.any(Promise), last: LAST });

    const present = place({ services: [] });
    come(present);
    expect(await shown.mock.calls[0][0].present).toEqual({ data: present, ...daysOf('branch-aaaaaaaa') });
    expect(loadBranchDays).toHaveBeenCalledTimes(1);
});

it('the days of a branch that is new since then are asked for anew', async () => {
    const { shown, come } = await open(LAST);
    await passes(200);
    come(place({ branches: [{ id: 'branch-aaaaaaaa' }, { id: 'branch-bbbbbbbb' }] }));
    const page = await shown.mock.calls[0][0].present;
    expect(Object.keys(page.hours)).toEqual(['branch-aaaaaaaa', 'branch-bbbbbbbb']);
    expect(loadBranchDays).toHaveBeenCalledTimes(2);
});

it.each([
    ['nothing was known', null, {}],
    ['it is older than a day', LAST, { hoursAgo: 25 }],
    ['nobody could book there then', place({ bookable: false }), {}],
    ['the link names a master who is new', LAST, { link: { branch: null, staff: 'bbbbbbbb', services: [] } }],
    ['the link names a branch that is new', LAST, { link: { branch: 'bbbbbbbb', staff: null, services: [] } }],
    ['the link names a service that is new', LAST, { link: { branch: null, staff: null, services: ['service-aaaaaaaa', 'service-bbbbbbbb'] } }],
])('the page waits for the present answer when %s', async (_why, kept, options) => {
    const { shown, come } = await open(kept, options);
    await passes(3000);
    expect(shown).not.toHaveBeenCalled();
    come(LAST);
    await passes(0);
    expect(shown).toHaveBeenCalledWith({ present: { data: LAST, ...daysOf('branch-aaaaaaaa') }, last: null });
});

it('the short link of a master who was known then opens at once', async () => {
    const { shown } = await open(LAST, { link: { branch: null, staff: 'aaaaaaaa', services: ['service-aaaaaaaa'] } });
    await passes(200);
    expect(shown).toHaveBeenCalledWith({ present: expect.any(Promise), last: LAST });
});

it('a place that is gone: nothing at once, and nothing behind the page of last time', async () => {
    const gone = await open(null);
    gone.come(null);
    await passes(0);
    expect(gone.shown).toHaveBeenCalledWith(null);

    const later = await open(LAST);
    await passes(200);
    later.come(null);
    expect(await later.shown.mock.calls[0][0].present).toBeNull();
});

it('a place nobody can book any more is told without waiting for its hours', async () => {
    jest.mocked(loadBranchDays).mockReturnValue(new Promise(() => {}));
    const { shown, come } = await open(LAST);
    await passes(200);
    const closed = place({ bookable: false });
    come(closed);
    expect(await shown.mock.calls[0][0].present).toEqual({ data: closed, hours: {}, closures: {} });
});

it('a failure is the failure of the page, or of what follows it', async () => {
    const soon = await open(LAST);
    soon.fail(new Error('the database is down'));
    await passes(0);
    expect(soon.failed).toHaveBeenCalledWith(new Error('the database is down'));

    const later = await open(LAST);
    await passes(200);
    later.fail(new Error('the database is down'));
    await expect(later.shown.mock.calls[0][0].present).rejects.toThrow('the database is down');
});
