import type { ReactNode } from 'react';

import { WorkTextsProvider } from './WorkTextsProvider';
import { workEn } from './dictionaries/en.work';
import { workKy } from './dictionaries/ky.work';
import { getServerLocale } from './server';

/**
 * The texts of the work cabinets (dictionaries/*.work.ts) for the pages inside. A client page never loads them:
 * scripts/check-i18n-client.mjs fails when a page outside this wrapper uses one.
 */
export async function WorkTexts({ children }: { children: ReactNode }) {
    const locale = await getServerLocale();
    return (
        <WorkTextsProvider locale={locale} dictionary={locale === 'en' ? workEn : locale === 'ky' ? workKy : undefined}>
            {children}
        </WorkTextsProvider>
    );
}
