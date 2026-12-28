'use client';

import { useEffect, useOptimistic } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { connectOpening, setOpening, type Opening } from '@/lib/openingPage';

/**
 * The line at the top of the window from a tap on a link until its page is on the screen. The state is optimistic and
 * is set inside the transition of the navigation, so React itself takes it back together with the new page: also when
 * the page redirects to the present one or the pressed link is gone (a closed menu).
 */
export function OpeningLine() {
    const { t } = useLanguage();
    const [opening, show] = useOptimistic<Opening | null>(null);
    useEffect(() => connectOpening(show), [show]);
    useEffect(() => setOpening(opening), [opening]);
    return opening ? <div role="progressbar" aria-label={t('common.loading')} className="kz-opening" /> : null;
}
