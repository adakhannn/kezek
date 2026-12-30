import { idFromLink } from '@shared-client/shareLinks';

import { loadBranchDays, type BranchDays } from '@/lib/publicBranchHours';
import { publicBusinessPageAtHand, type PublicBusinessPageData } from '@/lib/publicBusinessPageData';

/**
 * How long the page waits for the present answer before it shows what was known last time. A busy place answers sooner, and nobody sees two pages.
 * Who opens the site for the first time loses nothing by it: their browser is still fetching the styles.
 */
const SOON_MS = 200;
/** How old the answer of last time may be to be shown meanwhile, as on the home page. */
const LAST_TIME_MS = 24 * 60 * 60 * 1000;

/** All that the page of a place says: the place itself and the days of its branches. */
export type PlacePage = BranchDays & { data: PublicBusinessPageData };

export type OpenedPlace =
    | { present: PlacePage; last: null }
    /** The present answer is on its way; until then, the place as it was last known. */
    | { present: Promise<PlacePage | null>; last: PublicBusinessPageData };

/** What the link of a place may name (salonModel.SalonParams). */
type PlaceLink = { branch: string | null; staff: string | null; services: readonly string[] };

const branchIds = (data: PublicBusinessPageData): string[] => data.branches.map((branch) => branch.id);
const sameBranches = (one: PublicBusinessPageData, other: PublicBusinessPageData): boolean =>
    one.biz.id === other.biz.id && one.biz.tz === other.biz.tz && branchIds(one).join() === branchIds(other).join();

/** A master who came yesterday evening gives their own link to clients in the morning: a page that does not know them yet is not opened by it. */
function knowsAllOf(link: PlaceLink, data: PublicBusinessPageData): boolean {
    const known = (value: string | null, all: readonly { id: string }[]) => !value || idFromLink(value, all.map(({ id }) => id)) !== null;
    return known(link.branch, data.branches) && known(link.staff, data.staff) && link.services.every((id) => known(id, data.services));
}

async function soon<Answer>(work: Promise<Answer>): Promise<{ answer: Answer } | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, SOON_MS, null); });
    try {
        return await Promise.race([work.then((answer) => ({ answer })), late]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * The page of a place (W-009); null when there is no such place. Its answer is kept for a minute and not shown after that (lib/keepAnswer), and after a
 * quiet while the database takes a second or more to give a new one. Then the page begins with what was known last time. Whoever shows that leaves out
 * what a visitor relies on and may have changed since: the prices, the promotions, the hours and the closed days.
 */
export async function openPlacePage(slug: string, link: PlaceLink): Promise<OpenedPlace | null> {
    const { kept, now } = publicBusinessPageAtHand(slug);
    const last = kept.then((known) => (known?.answer?.bookable && Date.now() - known.readAt < LAST_TIME_MS ? known.answer : null));
    // The branches hardly ever change: their days are asked for beside the page and not after it.
    const beside = last.then((data) => {
        if (!data) return null;
        const days = loadBranchDays(data.biz, branchIds(data));
        days.catch(() => undefined);
        return { data, days };
    });
    const present = now.then(async (data): Promise<PlacePage | null> => {
        if (!data) return null;
        // Nobody can book there yet: the page says only that.
        if (!data.bookable) return { data, hours: {}, closures: {} };
        const early = await beside;
        return { data, ...(await (early && sameBranches(early.data, data) ? early.days : loadBranchDays(data.biz, branchIds(data)))) };
    });
    // Who leaves before the answer leaves its failure too.
    present.catch(() => undefined);
    const known = (await soon(present)) ? null : await last;
    if (known && knowsAllOf(link, known)) return { present, last: known };
    const page = await present;
    return page && { present: page, last: null };
}
