import 'server-only';

/**
 * DESK_PIN_SECRET (docs/RECEPTION_DESK.md; the name is older than the QR): the server's part of every code of the reception, the one in the QR and the one
 * that connects a tablet, and of the tablet's key. Only the owner of Kelchi creates it. Without it, or with one that is too short to be a secret, the
 * reception is off everywhere: the routes answer 503 and the interface does not mention it. It is not derived from another key: the codes are short, and
 * whoever holds the database must not be able to try them all.
 */
export function deskSecret(): string | null {
    const secret = process.env.DESK_PIN_SECRET?.trim() ?? '';
    return secret.length >= 32 ? secret : null;
}

/**
 * The public promise of the reception (a line on /pricing) is switched on separately and last, with RECEPTION_LAUNCHED=true: the secret is needed for the
 * first trial already, when no salon has the tablet yet. It is not a secret. The legal texts do not wait for it.
 */
export const receptionLaunched = (): boolean => receptionConfigured() && process.env.RECEPTION_LAUNCHED === 'true';

export const receptionConfigured = (): boolean => deskSecret() !== null;
