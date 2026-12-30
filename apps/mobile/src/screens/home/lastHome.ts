import { File, Paths } from 'expo-file-system';

import { logWarn } from '../../lib/log';

import { NO_FACTS, type HomePage } from './homeApi';

/*
 * The first page of the home list as it was answered last, kept on the phone: the next start of the app hangs these places at once and
 * puts the present list in their place. Public places only, so it is a plain file of the cache, which the system may clear.
 */

/** Another number when the shape of a page changes. */
const FILE_NAME = 'home-1.json';
/** As on the website (apps/web/src/lib/homeCatalog.ts): after a day too much may have changed. */
const SHOWN_FOR_MS = 24 * 60 * 60_000;

type Stored = { at: number; page: HomePage };

const file = () => new File(Paths.cache, FILE_NAME);

/** A page of another build may have another shape: the screen would fail on it at every start. */
const isWhole = ({ filters, kinds, salons }: HomePage) => 'audience' in filters && Array.isArray(kinds) && salons.every(({ branches }) => Array.isArray(branches));

export function keepHome(page: HomePage): void {
    try {
        // Who takes people from the queue and what is free of charge is promised by the present answer only.
        file().write(JSON.stringify({ at: Date.now(), page: { ...page, queues: [], facts: NO_FACTS } } satisfies Stored));
    } catch (error) {
        logWarn('Home', 'The list could not be kept on the phone', error);
    }
}

export function lastHome(): HomePage | null {
    try {
        const stored = file();
        if (!stored.exists) return null;
        const { at, page } = JSON.parse(stored.textSync()) as Stored;
        const age = Date.now() - at;
        // «Никого нет» is said by the present list only.
        return age >= 0 && age < SHOWN_FOR_MS && page.salons.length > 0 && isWhole(page) ? page : null;
    } catch (error) {
        logWarn('Home', 'The list of last time could not be read', error);
        return null;
    }
}
