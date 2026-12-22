/**
 * Русский словарь целиком: для сервера и тестов. В браузер он не попадает, там ru.client и ru.work.
 */
import type { Translations } from '../LanguageProvider';

import { clientRu } from './ru.client';
import { workRu } from './ru.work';

export const ru: Translations = { ...clientRu, ...workRu };
