import { colors } from '../../constants/colors';

export type MonogramColors = (typeof colors.monogram)[number];

/** A stable muted fill per name, so the same salon or person keeps one colour across lists. */
export function monogramColors(name: string | null | undefined): MonogramColors {
    const value = (name ?? '').trim();
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0;
    return colors.monogram[Math.abs(hash) % colors.monogram.length];
}

/** The first letter of a salon name for its monogram: «Тестовый бизнес 2» -> «Т». */
export function monogramLetter(name: string | null | undefined): string {
    const match = (name ?? '').trim().match(/[\p{L}\p{N}]/u);
    return match ? match[0].toLocaleUpperCase() : '?';
}
