const MAX_MS = 10_000;
/** About 15 characters a second: a comfortable reading pace for a short notice. */
const MS_PER_CHARACTER = 65;
const BASE_MS = 1500;

/** How long a notice has to stay so that a person reads it to the end (ms): by the length of its text, never more than 10 s. */
export function readingTimeMs(message: string): number {
    return Math.min(MAX_MS, BASE_MS + message.trim().length * MS_PER_CHARACTER);
}
