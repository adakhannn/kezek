/**
 * Кыргызский словарь целиком: для сервера и для чанка при смене языка (FE-06).
 */
import type { Translations } from '../LanguageProvider';

import { clientKy } from './ky.client';
import { workKy } from './ky.work';

export const ky: Translations = { ...clientKy, ...workKy };
