/**
 * The addresses a business gives to its clients on «Как рассказать клиентам»: the whole business, one of its branches, one master. They stay
 * on printed cards and in profiles for months. So they are short, for a small code that a camera reads at once, and name nothing that can
 * change: the link of a master does not say the branch, the page opens the one where the master works by then.
 */

/** So many last characters of an id tell the branches and the masters of one business apart. */
const SHORT = 8;

/** The id as it stands in a link: its end, or the whole of it when another one ends alike. */
export function linkId(id: string, all: readonly string[]): string {
    const end = id.slice(-SHORT);
    return all.some((other) => other !== id && other.endsWith(end)) ? id : end;
}

/** The id a link means: the whole one, or the only one that ends so. Null for a branch that has closed and a master who has left. */
export function idFromLink(value: string | null | undefined, all: readonly string[]): string | null {
    if (!value) return null;
    if (all.includes(value)) return value;
    const found = value.length >= SHORT ? all.filter((id) => id.endsWith(value)) : [];
    return found.length === 1 ? found[0] : null;
}

type Link = { branch?: string | null; staff?: string | null; services?: readonly string[] };
type Place = { branches: readonly { id: string }[]; staff: readonly { id: string; branch_id: string }[] };

/** Which branch and which master the page opens with. Chosen services know their branch themselves. */
export function openedByLink(link: Link, place: Place): { branch: string | null; staff: string | null } {
    const staff = idFromLink(link.staff, place.staff.map(({ id }) => id));
    const branch = idFromLink(link.branch, place.branches.map(({ id }) => id));
    const atWork = link.services?.length ? null : place.staff.find(({ id }) => id === staff)?.branch_id;
    return { branch: branch ?? atWork ?? null, staff };
}
