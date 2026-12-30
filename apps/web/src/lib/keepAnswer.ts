import { unstable_cache } from 'next/cache';

import { logWarn } from '@/lib/log';

/**
 * How long a visitor waits for the new answer before the old one is shown. After some minutes of quiet the database takes up to two
 * seconds for every query instead of some thirtieths of one, and a salon page asks it three times in a row: three seconds were too few.
 */
const WAIT_FOR_NEW_MS = 8000;
/** After a reading that failed or never came nobody else waits for a while: the old answer is shown at once. */
const REST_MS = 30_000;
/** Then an answer too old to be told is of no use, so the new one is waited for all the same, but not for long. */
const WAIT_AT_REST_MS = 2000;

export type Kept<Answer> = { readAt: number; answer: Answer };

/** For a page that shows what was known last time until the present answer has come. */
export type AtHand<Answer> = {
    /** What is kept, however old it is. Known at once: null when nothing is, and the first reading is under way. */
    kept: Promise<Kept<Answer> | null>;
    /** What the function itself answers. */
    now: Promise<Answer>;
};

export async function inTime<Answer>(work: Promise<Answer>, ms: number): Promise<Answer> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    });
    try {
        return await Promise.race([work, late]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * One public answer for every visitor, kept for `seconds` and not shown after that.
 *
 * unstable_cache alone gives an expired answer once more and reads the new one behind it, for the next visitor, however long ago the old
 * one was read. On a page nobody had opened since yesterday the first client saw yesterday's prices or «готовится к запуску», and the
 * search did not find a salon that had come in between (B-092). Here that client waits for the same reading and gets the new answer. The
 * old one is only for the time when the database fails or keeps silent, and only up to `oldSeconds` if they are given; without an answer to
 * give it throws, and a first reading that fails is not kept.
 *
 * `atHand` gives both: a page may show the old answer at once if it puts the new one in its place.
 */
export function keepAnswer<Args extends unknown[], Answer>(
    read: (...args: Args) => Promise<Answer>,
    { name, seconds, oldSeconds = Infinity, tag }: { name: string; seconds: number; oldSeconds?: number; tag: string },
): ((...args: Args) => Promise<Answer>) & { atHand: (...args: Args) => AtHand<Answer> } {
    const readNow = async (...args: Args): Promise<Kept<Answer>> => {
        const answer = await read(...args);
        return { readAt: Date.now(), answer };
    };
    let restUntil = 0;
    const atHand = (...args: Args): AtHand<Answer> => {
        // The reading Next starts by itself when the answer is too old; a second one would only slow both down.
        let started: Promise<Kept<Answer>> | undefined;
        let nothingKept = () => {};
        const nothing = new Promise<null>((resolve) => { nothingKept = () => resolve(null); });
        const look = unstable_cache(
            (...own: Args) => {
                started = readNow(...own);
                // A kept answer, too old or not, is given before this timer. Without one Next waits for the reading.
                setTimeout(nothingKept, 0);
                return started;
            },
            [name],
            { revalidate: seconds, tags: [tag] },
        );
        const found = look(...args);
        const now = found.then(async ({ readAt, answer }) => {
            const age = Date.now() - readAt;
            if (age < seconds * 1000) return answer;
            const mayBeTold = age < oldSeconds * 1000;
            const resting = Date.now() < restUntil;
            if (resting && mayBeTold) return answer;
            try {
                return (await inTime(started ?? readNow(...args), resting ? WAIT_AT_REST_MS : WAIT_FOR_NEW_MS)).answer;
            } catch (error) {
                // Who came during the rest does not prolong it: after it somebody waits the whole time again.
                if (!resting) restUntil = Date.now() + REST_MS;
                logWarn('KeepAnswer', `${name}: the new answer could not be read`, error);
                if (mayBeTold) return answer;
                throw error;
            }
        });
        // Who shows what is kept may have left before the new answer: then its failure is nobody's.
        now.catch(() => undefined);
        return { kept: Promise.race([found, nothing]).catch(() => null), now };
    };
    return Object.assign((...args: Args) => atHand(...args).now, { atHand });
}
