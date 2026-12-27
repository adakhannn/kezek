/**
 * Instagram, Facebook, Threads and TikTok open a link in a window of their own, and Google signs nobody in there
 * («disallowed_useragent»). The first clients of a salon come from exactly such a link, in its profile.
 */
const APPS: readonly [RegExp, string][] = [
    [/Instagram/i, 'Instagram'],
    [/Barcelona/i, 'Threads'],
    [/FBAN|FBAV|FB_IAB/, 'Facebook'],
    [/musical_ly|BytedanceWebview|trill_|TikTok/i, 'TikTok'],
];

/**
 * The app whose window shows the page, '' for one not known by name, null in an ordinary browser. An unknown one is seen
 * on Android only, where a WebView says «; wv)»: on an iPhone a page added to the home screen looks the same as a WebView,
 * and there Google works.
 */
export function embeddingApp(userAgent: string | null | undefined): string | null {
    if (!userAgent) return null;
    const known = APPS.find(([pattern]) => pattern.test(userAgent));
    if (known) return known[1];
    return /Android/.test(userAgent) && /; wv\)/.test(userAgent) ? '' : null;
}
