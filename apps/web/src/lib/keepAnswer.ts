import { unstable_cache } from 'next/cache';

import { logWarn } from '@/lib/log';

/**
 * How long a visitor waits for the new answer before the old one is shown. After some minutes of quiet the database takes up to two
 * seconds for every query instead of some thirtieths of one, and a salon page asks it three times in a row: three seconds were too few.
 */
const WAIT_FOR_NEW_MS = 8000;
/** After a reading that failed or never came nobody else waits for a while: the old answer is shown at once. */
const REST_MS = 30_000;

type Kept<Answer> = { readAt: number; answer: Answer };

async function inTime<Answer>(work: Promise<Answer>): Promise<Answer> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${WAIT_FOR_NEW_MS} ms`)), WAIT_FOR_NEW_MS);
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
 * old one is only for the time when the database fails or keeps silent; a first reading that fails throws and is not kept.
 */
export function keepAnswer<Args extends unknown[], Answer>(
    read: (...args: Args) => Promise<Answer>,
    { name, seconds, tag }: { name: string; seconds: number; tag: string },
): (...args: Args) => Promise<Answer> {
    const readNow = async (...args: Args): Promise<Kept<Answer>> => {
        const answer = await read(...args);
        return { readAt: Date.now(), answer };
    };
    let restUntil = 0;
    return async (...args) => {
        // The reading Next starts by itself when the answer is too old; a second one would only slow both down.
        let started: Promise<Kept<Answer>> | undefined;
        const kept = unstable_cache(
            (...own: Args) => {
                started = readNow(...own);
                return started;
            },
            [name],
            { revalidate: seconds, tags: [tag] },
        );
        const { readAt, answer } = await kept(...args);
        if (Date.now() - readAt < seconds * 1000 || Date.now() < restUntil) return answer;
        try {
            return (await inTime(started ?? readNow(...args))).answer;
        } catch (error) {
            restUntil = Date.now() + REST_MS;
            logWarn('KeepAnswer', `${name}: the new answer could not be read, the old one is shown`, error);
            return answer;
        }
    };
}
