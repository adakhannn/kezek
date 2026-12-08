import { colors } from '../../constants/colors';

export type MonogramColors = (typeof colors.monogram)[number];

/** A stable muted fill per name, so the same salon or person keeps one colour across lists. */
export function monogramColors(name: string | null | undefined): MonogramColors {
    const value = (name ?? '').trim();
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0;
    return colors.monogram[Math.abs(hash) % colors.monogram.length];
}

/** Generic words a salon name often starts with; the monogram skips them (direction C §3.8). */
const GENERIC_WORDS = new Set(['салон', 'красоты', 'барбершоп', 'студия']);
const QUOTES = /[«»"“”„‟'`’]/g;

function firstLetter(value: string): string | null {
    const match = value.match(/[\p{L}\p{N}]/u);
    return match ? match[0].toLocaleUpperCase() : null;
}

/**
 * The one letter of a salon's monogram: the first letter of the name after quotes and the words
 * «салон», «красоты», «барбершоп», «студия» are dropped — «Барбершоп «Тамерлан»» -> «Т»,
 * «Тестовый бизнес 2» -> «Т». A name made only of those words keeps its own first letter.
 */
export function monogramLetter(name: string | null | undefined): string {
    const raw = (name ?? '').trim();
    const words = raw.replace(QUOTES, ' ').split(/\s+/).filter(Boolean);
    const meaningful = words.filter((word) => !GENERIC_WORDS.has(word.toLocaleLowerCase('ru')));
    return firstLetter(meaningful.join(' ')) ?? firstLetter(raw) ?? '?';
}
