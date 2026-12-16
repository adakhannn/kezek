import { isClientAudience, type ClientAudience } from './audience';

/**
 * W-001 (docs/AUDIENCE_SPLIT.md, «Оттенок стороны»): a calm tint of the «Для кого» switch and of the home
 * header that follows the chosen side. Nothing else is tinted: not the buttons, not booking, not statuses.
 *
 * To take it off the website and the app, set AUDIENCE_TINT_ON to false: every screen then looks
 * as it does for a client who has not chosen a side.
 */
export const AUDIENCE_TINT_ON: boolean = true;

export type AudienceTint = {
    /** The fill under the home question and of the switch's track. */
    tint: string;
    /** The 1 px boundary of the switch: at least 3:1 against the tint and the surfaces around it. */
    edge: string;
};

/**
 * Women: linen (dry olive in the dark). Men: eucalyptus. Low chroma on purpose, so neither reads as a
 * status, an offer or free time. The website repeats the values in globals.css (`--audience-*`), where a
 * test keeps them equal; the app is dark only and takes `dark` in constants/colors.ts.
 */
export const AUDIENCE_TINTS: Record<'light' | 'dark', Record<ClientAudience, AudienceTint>> = {
    light: {
        women: { tint: '#f0e6cf', edge: '#85743f' },
        men: { tint: '#d5e5dc', edge: '#4f7a66' },
    },
    dark: {
        women: { tint: '#2b2a18', edge: '#948c5a' },
        men: { tint: '#15291f', edge: '#638f79' },
    },
};

/** The side to tint by; null («Всем», not chosen, switched off) keeps the neutral look. */
export function audienceTintSide(choice: unknown): ClientAudience | null {
    return AUDIENCE_TINT_ON && isClientAudience(choice) ? choice : null;
}
