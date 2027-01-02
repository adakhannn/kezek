/** @jest-environment node */
import { POSTER_LINES } from '@shared-client/shareTexts';

import { isBusinessBookable } from '@/lib/publicCatalog';
import { loadShare } from '@/lib/shareTargets';
import { readStaffReadiness } from '@/lib/staffReadiness';

import { asDbClient } from '../helpers/dbClientMock';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));
jest.mock('@/lib/publicCatalog', () => ({ isBusinessBookable: jest.fn() }));
jest.mock('@/lib/staffReadiness', () => ({ readStaffReadiness: jest.fn() }));

const CENTER = 'b0000000-0000-4000-8000-0000000000c1';
const SOUTH = 'b0000000-0000-4000-8000-0000000000c2';
const AIGUL = 'a0000000-0000-4000-8000-0000000000a1';
const BEK = 'a0000000-0000-4000-8000-0000000000a2';
const NEW = 'a0000000-0000-4000-8000-0000000000a3';

type Rows = { data: unknown; error?: unknown };
let tables: Record<'businesses' | 'branches' | 'staff', Rows>;
let hidden: Rows;
const filters: [string, string, unknown][] = [];

/** Answers a table with its rows and remembers what they were asked by. */
const admin = asDbClient<Parameters<typeof loadShare>[0]>({
    from: (table: keyof typeof tables) => {
        const answer = { error: null, ...tables[table] };
        const query = {
            select: () => query,
            eq: (column: string, value: unknown) => { filters.push([table, column, value]); return query; },
            order: () => Promise.resolve(answer),
            maybeSingle: () => Promise.resolve(answer),
        };
        return query;
    },
    rpc: () => Promise.resolve({ error: null, ...hidden }),
});

beforeEach(() => {
    filters.length = 0;
    tables = {
        businesses: { data: { name: 'Салон Ак', slug: 'salon-ak', tz: 'Asia/Bishkek' } },
        branches: { data: [{ id: CENTER, name: 'Центр' }, { id: SOUTH, name: 'Южный' }] },
        staff: { data: [{ id: AIGUL, full_name: 'Айгуль', branch_id: CENTER }, { id: BEK, full_name: 'Бек', branch_id: SOUTH }, { id: NEW, full_name: 'Чолпон', branch_id: CENTER }] },
    };
    hidden = { data: [] };
    jest.mocked(isBusinessBookable).mockResolvedValue(true);
    jest.mocked(readStaffReadiness).mockResolvedValue({ withServices: new Set([AIGUL, BEK, NEW]), withSchedule: new Set([AIGUL, BEK]) });
});

const page = 'https://kelchi.kg/b/salon-ak';

it('offers the whole business, its branches and the masters clients can book, each with a short link and their own words', async () => {
    const share = await loadShare(admin, 'biz-1');

    expect(share?.bookable).toBe(true);
    expect(share?.targets).toEqual([
        { kind: 'business', id: 'biz-1', url: page, words: { name: 'Салон Ак', place: null, address: 'kelchi.kg/b/salon-ak' }, branch: null },
        { kind: 'branch', id: CENTER, url: `${page}?branch=000000c1`, words: { name: 'Салон Ак', place: 'Центр', address: 'kelchi.kg/b/salon-ak' }, branch: null },
        { kind: 'branch', id: SOUTH, url: `${page}?branch=000000c2`, words: { name: 'Салон Ак', place: 'Южный', address: 'kelchi.kg/b/salon-ak' }, branch: null },
        ...[[CENTER, 'Центр'], [SOUTH, 'Южный']].map(([id, branch]) => ({
            kind: 'hall', id: `hall-${id}`, url: `https://kelchi.kg/h/${id}`, branch,
            words: { name: 'Салон Ак', place: branch, address: 'kelchi.kg/b/salon-ak', lines: POSTER_LINES.hall },
        })),
        { kind: 'master', id: AIGUL, url: `${page}?staff=000000a1`, words: { name: 'Айгуль', place: 'Салон Ак', address: 'kelchi.kg/b/salon-ak' }, branch: 'Центр', branchId: CENTER },
        { kind: 'master', id: BEK, url: `${page}?staff=000000a2`, words: { name: 'Бек', place: 'Салон Ак', address: 'kelchi.kg/b/salon-ak' }, branch: 'Южный', branchId: SOUTH },
    ]);
    // A link of somebody without a schedule would show no time at all.
    expect(share?.waiting).toEqual(['Чолпон']);
    expect(share?.overPlan).toEqual([]);
    // Closed branches and former masters are not asked for.
    expect(filters).toEqual(expect.arrayContaining([['branches', 'is_active', true], ['staff', 'is_active', true], ['staff', 'biz_id', 'biz-1']]));
});

it('does not offer the only branch apart from the business', async () => {
    tables.branches = { data: [{ id: CENTER, name: 'Центр' }] };
    tables.staff = { data: [{ id: AIGUL, full_name: 'Айгуль', branch_id: CENTER }] };
    const share = await loadShare(admin, 'biz-1');
    expect(share?.targets.map(({ kind, branch, branchId }) => [kind, branch, branchId])).toEqual([['business', null, undefined], ['hall', null, undefined], ['master', null, CENTER]]);
});

it('does not write the name of a person twice when the business is called after them', async () => {
    tables.staff = { data: [{ id: AIGUL, full_name: 'Салон Ак ', branch_id: CENTER }] };
    const share = await loadShare(admin, 'biz-1');
    expect(share?.targets.at(-1)?.words).toMatchObject({ name: 'Салон Ак ', place: null });
});

it('names apart the masters above the plan, whom clients do not see', async () => {
    hidden = { data: [BEK, NEW] };
    const share = await loadShare(admin, 'biz-1');
    expect(share?.targets.filter(({ kind }) => kind === 'master').map(({ id }) => id)).toEqual([AIGUL]);
    expect(share).toMatchObject({ waiting: [], overPlan: ['Бек', 'Чолпон'] });
});

it('calls nobody unready when services and schedules could not be read', async () => {
    jest.mocked(readStaffReadiness).mockResolvedValue(null);
    const share = await loadShare(admin, 'biz-1');
    expect(share?.targets.filter(({ kind }) => kind === 'master')).toHaveLength(3);
    expect(share?.waiting).toEqual([]);
});

it('gives a master only their own link', async () => {
    const share = await loadShare(admin, 'biz-1', { staffId: BEK });
    expect(share?.targets.map(({ kind, id }) => [kind, id])).toEqual([['master', BEK]]);
    expect(share?.waiting).toEqual([]);
    expect(readStaffReadiness).toHaveBeenLastCalledWith(admin, 'biz-1', { tz: 'Asia/Bishkek', staffId: BEK });
});

it('gives an administrator the business and what is in their branches', async () => {
    const share = await loadShare(admin, 'biz-1', { branchIds: [SOUTH] });
    expect(share?.targets.map(({ kind, id }) => [kind, id])).toEqual([['business', 'biz-1'], ['branch', SOUTH], ['hall', `hall-${SOUTH}`], ['master', BEK]]);
    // Чолпон works in the other branch.
    expect(share?.waiting).toEqual([]);
});

it.each(['businesses', 'branches', 'staff'] as const)('says that %s could not be read instead of showing a part', async (table) => {
    tables[table] = { data: null, error: { message: 'offline' } };
    expect(await loadShare(admin, 'biz-1')).toBeNull();
});
