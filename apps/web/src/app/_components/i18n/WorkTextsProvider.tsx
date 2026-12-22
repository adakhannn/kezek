'use client';

import type { ReactNode } from 'react';

import { ExtraTextsProvider, type Translations } from './LanguageProvider';
import { workRu } from './dictionaries/ru.work';

/** The browser side of WorkTexts: this module is what brings the Russian work texts to the page. */
export function WorkTextsProvider({ children, locale, dictionary }: { children: ReactNode; locale: 'ru' | 'en' | 'ky'; dictionary?: Translations }) {
    return <ExtraTextsProvider russian={workRu} locale={locale} dictionary={dictionary}>{children}</ExtraTextsProvider>;
}
