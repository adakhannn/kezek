import { unstable_cache } from 'next/cache';

import { logWarn } from '@/lib/log';

/** How long a visitor waits for the new answer before the old one is shown. */
const WAIT_FOR_NEW_MS = 3000;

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
 * search did not find a salon that had come in between (B-092). Here that client gets the new answer. The old one is only for the time
 * when the database fails or keeps silent; a first reading that fails throws and is not kept.
 */
export function keepAnswer<Args extends unknown[], Answer>(
    read: (...args: Args) => Promise<Answer>,
    { name, seconds, tag }: { name: string; seconds: number; tag: string },
): (...args: Args) => Promise<Answer> {
    const kept = unstable_cache(
        async (...args: Args) => ({ readAt: Date.now(), answer: await read(...args) }),
        [name],
        { revalidate: seconds, tags: [tag] },
    );
    return async (...args) => {
        const { readAt, answer } = await kept(...args);
        if (Date.now() - readAt < seconds * 1000) return answer;
        try {
            return await inTime(read(...args));
        } catch (error) {
            logWarn('KeepAnswer', `${name}: the new answer could not be read, the old one is shown`, error);
            return answer;
        }
    };
}
