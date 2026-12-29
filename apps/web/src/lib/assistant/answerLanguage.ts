import type { ReportsLocale } from '@/lib/reports/reportsTypes';

const LANGUAGE: Record<ReportsLocale, string> = {
    ru: 'русский',
    ky: 'кыргызский',
    en: 'английский (English)',
};

/**
 * The answer-language line of the per-message context (owner assistant, client chat, WhatsApp). The model follows the
 * language of the message itself: Kyrgyz is often typed on a Russian keyboard without ң, ө, ү, so no letter check can tell
 * it from Russian. The locale (interface language, or the last language in WhatsApp) is only the fallback.
 *
 * `kyrgyz`: the words themselves leave no doubt (surelyKyrgyz). The small model of the booking chat once answered such a message in
 * Russian, after tool results in Russian (B-112), so it is told the language instead of the rule.
 */
export function answerLanguageLine(locale: ReportsLocale, kyrgyz = false): string {
    if (kyrgyz) {
        return 'The client\'s last message is in Kyrgyz. Write the whole answer in Kyrgyz, in Cyrillic letters, although the tool results are in Russian or English. '
            + 'Never say that you can answer in one language only.';
    }
    return 'Отвечай на языке последнего сообщения пользователя: кыргызском, русском или английском. '
        + 'Кыргызский часто пишут русскими буквами, без ң, ө, ү («Кыргызча жазсам болобу?») — это кыргызский, отвечай по-кыргызски. '
        + 'Если пользователь просит отвечать на одном из этих языков, отвечай на нём и дальше. '
        + `Если по сообщению язык не понять (время, число, имя), продолжай на языке разговора, а в начале разговора — ${LANGUAGE[locale]}. `
        + 'Никогда не говори, что можешь отвечать только на одном языке.';
}
