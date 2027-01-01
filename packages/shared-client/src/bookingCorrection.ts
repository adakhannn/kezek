import type { BookingCorrectionResultDto } from './types';

/**
 * «Исправить статус» of a finished visit (docs/FINANCE_RULES.md): what the window tells the owner before it is done, the same on the
 * site and in the app; each side has the words in its own dictionaries.
 */
export type CorrectionNote =
    | { kind: 'money_out' | 'money_in' | 'money_back' | 'tips_out' | 'tips_back' | 'certificate_back' | 'certificate_used' | 'certificate_short'; amount: number }
    | { kind: 'entered' | 'to_enter' | 'status_only' }
    | { kind: 'package_back' | 'package_used' | 'promotion_undone' | 'promotion_used'; name: string };

export function correctionNotes(result: BookingCorrectionResultDto, locale: string): CorrectionNote[] {
    const back = result.status === 'no_show';
    const { benefit, line } = result;
    const notes: CorrectionNote[] = [];
    if (result.money === 'moved') {
        if (line) notes.push({ kind: back ? 'money_out' : line.restored ? 'money_back' : 'money_in', amount: line.amount });
        if (line && line.tips > 0) notes.push({ kind: back ? 'tips_out' : 'tips_back', amount: line.tips });
        if (line?.certificate) notes.push({ kind: back ? 'certificate_back' : 'certificate_used', amount: line.certificate });
        if (!back && line?.certificate_short) notes.push({ kind: 'certificate_short', amount: line.certificate_short });
    } else {
        notes.push({ kind: result.money === 'none' ? 'status_only' : result.money });
    }
    if (benefit) {
        const name = (locale === 'ky' ? benefit.name_ky : locale === 'en' ? benefit.name_en : null) || benefit.name_ru || '';
        notes.push({ kind: benefit.kind === 'package' ? (back ? 'package_back' : 'package_used') : (back ? 'promotion_undone' : 'promotion_used'), name });
    }
    return notes;
}

/** The most the server takes for one visit. */
const MAX_VISIT_AMOUNT = 100_000_000;

/** «1 200» or «1200,50» as a number; null when it is not the price of a visit. */
export function parseVisitAmount(text: string): number | null {
    const value = text.replace(/\s/g, '').replace(',', '.');
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) return null;
    const amount = Number(value);
    return amount <= MAX_VISIT_AMOUNT ? amount : null;
}

/** A finished visit may be corrected until this time; an app or a page left open overnight does not offer it any more. */
export function isCorrectable(until: string | null | undefined, now: Date = new Date()): until is string {
    return !!until && Date.parse(until) > now.getTime();
}
