/**
 * English dictionary in full: for the server, and the chunk a browser loads on a locale switch (FE-06).
 */
import type { Translations } from '../LanguageProvider';

import { clientEn } from './en.client';
import { workEn } from './en.work';

export const en: Translations = { ...clientEn, ...workEn };
