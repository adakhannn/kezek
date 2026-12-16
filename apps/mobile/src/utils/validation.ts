/**
 * Утилиты для валидации форм
 */

import { phoneToSend } from '@shared-client/phoneInput';
import { normalizePhoneE164 } from '@shared-client/validation';

import { createTranslate, type Translate } from '../i18n/translate';

const translateRu: Translate = createTranslate('ru');

export function validateEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

export function validatePhone(phone: string): boolean {
    return normalizePhoneE164(phone) !== null;
}

export function validateName(name: string): boolean {
    // Имя должно содержать минимум 2 символа и максимум 100
    const trimmed = name.trim();
    return trimmed.length >= 2 && trimmed.length <= 100;
}

/** The E.164 form to send (the shared normalizePhoneE164); a text that is not a number goes as typed. */
export function normalizePhone(phone: string): string {
    return phoneToSend(phone);
}

/** The validation message of a field in the screen's language (`t` from `useLanguage()`); Russian without `t`. */
export function getValidationError(field: string, value: string, t: Translate = translateRu): string | null {
    switch (field) {
        case 'email':
            if (!value.trim()) return t('cabinet.validation.emailRequired');
            if (!validateEmail(value)) return t('cabinet.validation.emailInvalid');
            return null;
        case 'phone':
            if (!value.trim()) return t('cabinet.validation.phoneRequired');
            if (!validatePhone(value)) return t('ui.phone.invalid');
            return null;
        case 'name':
            if (!value.trim()) return t('cabinet.validation.nameRequired');
            if (!validateName(value)) return t('cabinet.validation.nameLength');
            return null;
        case 'code':
            if (!value.trim()) return t('cabinet.validation.codeRequired');
            if (value.length !== 6) return t('cabinet.validation.codeLength');
            if (!/^\d+$/.test(value)) return t('cabinet.validation.codeDigits');
            return null;
        default:
            return null;
    }
}

