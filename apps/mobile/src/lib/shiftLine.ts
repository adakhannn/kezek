import { isShiftPaymentMethod, type ShiftPaymentMethod } from '@core-domain/finance';

import type { MobileI18nKey, Translate } from '../i18n';
import { createTranslate } from '../i18n/translate';
import { getApiErrorStatus, getRawErrorMessage } from './errors';

/*
 * A shift line's money beyond the amount (docs/FINANCE_RULES.md, wave 2a): how the client paid,
 * the tip (100% to the master, outside the turnover) and the promotion discount the salon pays.
 * The master's shift screen and the owner's shift editor show and edit them the same way.
 */

export type { ShiftPaymentMethod };

/** The methods a person picks; «Пакет» is set by the server for a package visit, never by hand. */
export const MANUAL_PAYMENT_METHODS = ['cash', 'card', 'transfer'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABEL: Record<ShiftPaymentMethod, MobileI18nKey> = {
    cash: 'finance.payment.cash',
    card: 'finance.payment.card',
    transfer: 'finance.payment.transfer',
    package: 'finance.payment.package',
};

/** The line's method as saved; a line from before wave 2a (no field) was paid in cash. */
export function linePaymentMethod(value: unknown): ShiftPaymentMethod {
    return isShiftPaymentMethod(value) ? value : 'cash';
}

const MAX_AMOUNT = 100_000_000;

/** The tip field: empty is 0, otherwise a number 0…100 000 000 (a comma counts as the decimal mark). */
export function parseTipAmount(input: string): number | null {
    const raw = input.trim().replace(',', '.');
    if (!raw) return 0;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= MAX_AMOUNT ? value : null;
}

export function positiveAmount(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The line's payment and tip as the save command carries them. A package line keeps its method by
 * leaving the key out (the server keeps saved values for omitted keys and sets «package» itself).
 */
export function linePaymentFields(paymentMethod: ShiftPaymentMethod | undefined, tipAmount: number | undefined): { paymentMethod?: ManualPaymentMethod; tipAmount?: number } {
    return {
        ...(paymentMethod && paymentMethod !== 'package' ? { paymentMethod } : {}),
        ...(typeof tipAmount === 'number' && Number.isFinite(tipAmount) ? { tipAmount } : {}),
    };
}

const LOCKED_TEXTS = (['ru', 'ky', 'en'] as const).map((locale) => createTranslate(locale)('finance.bookingRowLocked'));

/**
 * The server refused to remove or relink a saved booking row (409, SQL SHIFT_BOOKING_ROW_LOCKED).
 * The API has no code for it, only its message in the app language, which our dictionary repeats.
 */
export function isBookingRowLockedError(error: unknown): boolean {
    if (getApiErrorStatus(error) !== 409) return false;
    const message = getRawErrorMessage(error).trim();
    return LOCKED_TEXTS.some((text) => message === text || message.includes(text));
}

/**
 * The short lines under a shift line: its method (when not cash), tip and discount. The discount says
 * whose it is when the server tells (R11: «Скидка по карте» for a discount card, «Скидка по акции»
 * otherwise); a booking line not saved yet says the benefit is computed on save (P5).
 */
export function shiftLineNotes(
    item: {
        paymentMethod?: unknown;
        tipAmount?: unknown;
        discountAmount?: unknown;
        /** Newer servers: 'package' (a discount card) or 'promotion'. */
        discountSource?: unknown;
        id?: string | null;
        bookingId?: string | null;
    },
    money: (value: number) => string,
    t: Translate,
): string[] {
    const method = linePaymentMethod(item.paymentMethod);
    const tip = positiveAmount(item.tipAmount);
    const discount = positiveAmount(item.discountAmount);
    const cardDiscount = item.discountSource === 'package' || item.discountSource === 'card';
    return [
        method !== 'cash' ? t(PAYMENT_METHOD_LABEL[method]) : null,
        tip > 0 ? t('finance.tipLine', { amount: money(tip) }) : null,
        discount > 0 ? t(cardDiscount ? 'finance.discountLineCard' : 'finance.discountLine', { amount: money(discount) }) : null,
        item.bookingId && !item.id && discount === 0 ? t('finance.benefitOnSave') : null,
    ].filter((line): line is string => !!line);
}
