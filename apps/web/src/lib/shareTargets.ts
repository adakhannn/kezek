import { linkId } from '@shared-client/shareLinks';
import { POSTER_LINES } from '@shared-client/shareTexts';

import type { PosterWords } from '@/components/share/posterDrawing';
import { publicBookingUrl } from '@/lib/bookingLink';
import { logError } from '@/lib/log';
import { isBusinessBookable } from '@/lib/publicCatalog';
import { readStaffReadiness } from '@/lib/staffReadiness';
import type { DbQueryClient } from '@/lib/supabaseTypes';

/** One link to give to the clients: of the whole business, of a branch, of a master; and the one that hangs in the hall of a branch. */
export type ShareTarget = {
    kind: 'business' | 'branch' | 'master' | 'hall';
    /** The business, the branch or the master, «hall-<branch>» of a hall: «?for=» of the page. */
    id: string;
    url: string;
    /** What stands on its poster. */
    words: PosterWords;
    /** Where the master works, in a business with several branches. */
    branch: string | null;
    /** The same by id, always known of a master: two branches may share a name. */
    branchId?: string;
};

export type Share = {
    /** Clients can book this business now. */
    bookable: boolean;
    /** The clients may join the live queue by themselves: «Сейчас» of the hall. */
    queue: boolean;
    targets: ShareTarget[];
    /** Masters nobody can book yet, without services or a schedule: a link of theirs would show nothing. */
    waiting: string[];
    /** Masters above the limit of the plan: clients do not see them. */
    overPlan: string[];
};

/** Whose links are asked for: a master shares only their own, an administrator those of their branches. */
type Scope = { staffId?: string; branchIds?: readonly string[] };

/**
 * What «Как рассказать клиентам» offers. For a caller whose right to this business is already checked; the service client, because the
 * schedules of the masters are hidden from some of them. Null: could not be read.
 */
export async function loadShare(admin: DbQueryClient, bizId: string, scope: Scope = {}): Promise<Share | null> {
    const business = await admin.from('businesses').select('name, slug, tz, walk_in_queue_mode').eq('id', bizId).maybeSingle();
    if (business.error || !business.data?.slug) {
        logError('ShareTargets', 'The business was not read', { bizId, error: business.error });
        return null;
    }
    const { name, slug, tz } = business.data;
    const [branches, staff, hidden, readiness, bookable] = await Promise.all([
        admin.from('branches').select('id, name').eq('biz_id', bizId).eq('is_active', true).order('name'),
        admin.from('staff').select('id, full_name, branch_id').eq('biz_id', bizId).eq('is_active', true).order('full_name'),
        admin.rpc('online_hidden_staff_ids', { p_biz: bizId }),
        readStaffReadiness(admin, bizId, { tz, staffId: scope.staffId }),
        isBusinessBookable(admin, bizId),
    ]);
    if (branches.error || staff.error) {
        logError('ShareTargets', 'The branches and the masters were not read', { bizId, error: branches.error ?? staff.error });
        return null;
    }

    const page = publicBookingUrl(slug);
    const address = page.replace(/^https?:\/\//, '');
    const several = branches.data.length > 1;
    const branchIds = branches.data.map(({ id }) => id);
    const staffIds = staff.data.map(({ id }) => id);
    const inScope = (branchId: string) => !scope.branchIds || scope.branchIds.includes(branchId);

    const places: ShareTarget[] = scope.staffId ? [] : [
        { kind: 'business', id: bizId, url: page, words: { name, place: null, address }, branch: null },
        // The only branch is the business itself.
        ...(several ? branches.data.filter(({ id }) => inScope(id)) : []).map((branch): ShareTarget => ({
            kind: 'branch', id: branch.id, url: `${page}?branch=${linkId(branch.id, branchIds)}`, words: { name, place: branch.name, address }, branch: null,
        })),
        ...branches.data.filter(({ id }) => inScope(id)).map((branch): ShareTarget => ({
            kind: 'hall', id: `hall-${branch.id}`, url: `${page.split('/b/')[0]}/h/${branch.id}`,
            words: { name, place: several ? branch.name : null, address, lines: POSTER_LINES.hall }, branch: several ? branch.name : null,
        })),
    ];

    const aboveThePlan = new Set(Array.isArray(hidden.data) ? hidden.data.map(String) : []);
    // Services and schedules that could not be read call nobody unready.
    const ready = (id: string) => !readiness || (readiness.withServices.has(id) && readiness.withSchedule.has(id));
    const asked = staff.data.filter((master) => (scope.staffId ? master.id === scope.staffId : inScope(master.branch_id)));
    const inPlan = asked.filter(({ id }) => !aboveThePlan.has(id));
    const names = (masters: typeof asked) => masters.map((master) => master.full_name);
    return {
        bookable,
        queue: business.data.walk_in_queue_mode === 'clients',
        targets: [
            ...places,
            ...inPlan.filter(({ id }) => ready(id)).map((master): ShareTarget => ({
                kind: 'master',
                id: master.id,
                url: `${page}?staff=${linkId(master.id, staffIds)}`,
                // A business of one person is often called by their name: it is not written twice.
                words: { name: master.full_name, place: master.full_name.trim() === name.trim() ? null : name, address },
                branch: several ? branches.data.find(({ id }) => id === master.branch_id)?.name ?? null : null,
                branchId: master.branch_id,
            })),
        ],
        waiting: names(inPlan.filter(({ id }) => !ready(id))),
        overPlan: names(asked.filter(({ id }) => aboveThePlan.has(id))),
    };
}
