import 'server-only';

/**
 * DESK_PIN_SECRET (docs/RECEPTION_DESK.md): the server's part of every PIN of the reception desk. Only the owner of Kezek creates it. Without it,
 * or with one that is too short to be a secret, the desk is off everywhere: the routes answer 503 and the interface does not mention it.
 * It is not derived from another key: whoever holds the database must not be able to try 10 000 PINs.
 */
export function deskSecret(): string | null {
    const secret = process.env.DESK_PIN_SECRET?.trim() ?? '';
    return secret.length >= 32 ? secret : null;
}

/**
 * The public promise of the desk (a line on /pricing) is switched on separately and last, with RECEPTION_LAUNCHED=true: the secret is needed for the
 * first trial already, when no salon has the desk yet. It is not a secret. The legal texts do not wait for it.
 */
export const receptionLaunched = (): boolean => receptionConfigured() && process.env.RECEPTION_LAUNCHED === 'true';

export const receptionConfigured = (): boolean => deskSecret() !== null;
