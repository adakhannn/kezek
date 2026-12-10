type Translate = (key: string, fallback?: string) => string;

/**
 * Human text of a failed promotion save (R10): never a machine code. The API answers validation errors with
 * `details: { field, code }` and an already localized `message`; the field/code mapping below covers answers
 * without a message (and older servers).
 */
export function promotionSaveErrorMessage(response: unknown, t: Translate, fallback?: string): string {
    const payload = response && typeof response === 'object'
        ? response as { error?: unknown; message?: unknown; details?: { field?: unknown; code?: unknown } | null }
        : null;
    const field = payload?.details?.field;
    const code = payload?.details?.code;
    if (code === 'promotion_type_unavailable' || field === 'promotion_type' || payload?.error === 'promotion_type_unavailable') {
        return t('promotion.typeUnavailable', 'Этот тип акции пока недоступен');
    }
    if (payload?.error === 'validation') {
        if (field === 'params.visit_count') {
            return t('branches.promotions.validation.visitCount', 'Количество визитов — целое число от 2 до 1000');
        }
        if (field === 'params.discount_percent') {
            return t('branches.promotions.validation.discount', 'Процент скидки — целое число от 1 до 100');
        }
        if (typeof payload.message === 'string' && payload.message.trim()) return payload.message;
        return t('branches.promotions.validation.general', 'Проверьте параметры акции и попробуйте снова');
    }
    if (typeof payload?.message === 'string' && payload.message.trim() && payload.error !== 'internal') return payload.message;
    return fallback ?? t('branches.promotions.error.save', 'Ошибка сохранения акции');
}
