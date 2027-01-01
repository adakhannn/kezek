// apps/web/src/app/staff/finance/components/ClientEditForm.tsx

import { formatInTimeZone } from 'date-fns-tz';
import { useState, useEffect, useMemo, useCallback, memo } from 'react';

import type { ShiftItem, Booking, ServiceName } from '../types';
import { deduplicateServiceNameString, getServiceName } from '../utils';
import { bookingPrice, servicesPrice } from '../utils/catalogPrice';
import { validateShiftItem } from '../utils/validation';

import { LineCertificate } from './LineCertificate';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { shiftLineBenefitLabel } from '@/lib/finance/shiftLineLabel';

/** A line paid by a visit package is set by the server (the benefit), never chosen by hand. */
const MANUAL_PAYMENT_METHODS = ['cash', 'card', 'transfer'] as const;

interface ClientEditFormProps {
    item: ShiftItem;
    idx: number;
    allItems: ShiftItem[];
    bookings: Booking[];
    serviceOptions: ServiceName[];
    isOpen: boolean;
    isReadOnly: boolean;
    isSaving?: boolean; // Флаг для блокировки кнопки сохранения
    onUpdate: (idx: number, item: ShiftItem) => void;
    onSave?: (idx: number) => void;
    onCollapse: (idx: number) => void;
}

function ClientEditFormInner({
    item,
    idx,
    allItems,
    bookings,
    serviceOptions,
    isOpen,
    isReadOnly,
    isSaving = false,
    onUpdate,
    onSave,
    onCollapse,
}: ClientEditFormProps) {
    const tz = useBusinessTimeZone();
    const { t, locale } = useLanguage();
    const tr = t as (key: string, fallback: string) => string;
    const benefitLabel = shiftLineBenefitLabel({
        discountAmount: item.discountAmount,
        discountSource: item.discountSource,
        benefitKind: item.benefitKind,
        benefitName: item.benefitName,
        benefitNameKy: item.benefitNameKy,
        benefitNameEn: item.benefitNameEn,
        packageAmount: item.packageAmount,
        serviceAmount: item.serviceAmount,
    }, locale, tr);
    // FINANCE_RULES: once saved, a booking row keeps its booking (the server rejects a relink or a
    // removal with SHIFT_BOOKING_ROW_LOCKED). The booking the row had when the form opened is the saved one.
    const [savedBookingId] = useState<string | null>(() => (item.id ? item.bookingId ?? null : null));
    const bookingLocked = Boolean(savedBookingId);
    const paymentMethod = item.paymentMethod ?? 'cash';
    
    // Валидация item с debounce для избежания лишних проверок
    const [validationErrors, setValidationErrors] = useState<{
        clientName?: string;
        serviceName?: string;
        serviceAmount?: string;
        consumablesAmount?: string;
    }>({});
    
    // Отслеживаем, какие поля были "тронуты" (получили фокус и потеряли его)
    const [touchedFields, setTouchedFields] = useState<Set<string>>(new Set());
    
    // Валидируем item при изменении (с небольшой задержкой для избежания лишних проверок)
    // Но показываем ошибки только для "тронутых" полей
    useEffect(() => {
        const timeoutId = setTimeout(() => {
            const validation = validateShiftItem(item);
            // Показываем ошибки только для тронутых полей
            const filteredErrors: typeof validationErrors = {};
            if (touchedFields.has('clientName') && validation.errors.clientName) {
                filteredErrors.clientName = validation.errors.clientName;
            }
            if (touchedFields.has('serviceName') && validation.errors.serviceName) {
                filteredErrors.serviceName = validation.errors.serviceName;
            }
            if (touchedFields.has('serviceAmount') && validation.errors.serviceAmount) {
                filteredErrors.serviceAmount = validation.errors.serviceAmount;
            }
            if (touchedFields.has('consumablesAmount') && validation.errors.consumablesAmount) {
                filteredErrors.consumablesAmount = validation.errors.consumablesAmount;
            }
            setValidationErrors(filteredErrors);
        }, 300); // 300ms debounce
        
        return () => clearTimeout(timeoutId);
    }, [item, touchedFields]);
    
    // Обработчик потери фокуса - помечаем поле как "тронутое" и валидируем его
    const handleBlur = useCallback((fieldName: string) => {
        setTouchedFields((prev) => new Set(prev).add(fieldName));
        // Немедленная валидация поля при потере фокуса
        const validation = validateShiftItem(item);
        setValidationErrors((prev) => ({
            ...prev,
            [fieldName]: validation.errors[fieldName as keyof typeof validation.errors],
        }));
    }, [item]);
    
    // Проверяем, есть ли ошибки валидации (для всех полей, не только тронутых)
    const hasErrors = useMemo(() => {
        const fullValidation = validateShiftItem(item);
        return Object.keys(fullValidation.errors).length > 0;
    }, [item]);

    // Список всех текущих ошибок для блока «Обнаружены ошибки валидации» (чтобы пользователь видел, что именно исправить)
    const errorMessagesForSummary = useMemo(() => {
        const validation = validateShiftItem(item);
        const err = validation.errors;
        const list: string[] = [];
        if (err.clientName) list.push(err.clientName);
        if (err.serviceName) list.push(err.serviceName);
        if (err.serviceAmount) list.push(err.serviceAmount);
        if (err.consumablesAmount) list.push(err.consumablesAmount);
        return list;
    }, [item]);

    const handleBookingChange = (bookingId: string | null) => {
        const booking = bookingId ? bookings.find((b) => b.id === bookingId) : null;
        const servicesArray = booking?.services
            ? Array.isArray(booking.services)
                ? booking.services
                : [booking.services]
            : [];
        const serviceLabel =
            servicesArray.length > 0
                ? servicesArray.map((s) => getServiceName(s, locale)).join(' + ')
                : null;
        
        // Если bookingId убран и нет брони, генерируем автоматическое имя "Клиент N",
        // избегая дубликатов по текущему списку клиентов.
        let newClientName = item.clientName;
        if (!bookingId && !booking) {
            const clientLabel = t('staff.finance.clients.client', 'Клиент');
            const usedNames = new Set(
                allItems
                    .filter((_, i) => i !== idx)
                    .map((it) => it.clientName)
                    .filter(Boolean) as string[],
            );
            let nextIndex = 1;
            while (usedNames.has(`${clientLabel} ${nextIndex}`)) {
                nextIndex += 1;
            }
            newClientName = `${clientLabel} ${nextIndex}`;
        }
        
        onUpdate(idx, {
            ...item,
            bookingId,
            clientName: booking
                ? booking.client_name || booking.client_phone || item.clientName
                : newClientName,
            serviceName: serviceLabel ?? item.serviceName,
            // The price fills in, as in the app, and stays editable.
            serviceAmount: (booking && bookingPrice(booking)) ?? item.serviceAmount,
        });
    };

    const handleServiceAmountChange = (serviceAmount: number) => {
        onUpdate(idx, { ...item, serviceAmount });
    };

    const handleConsumablesAmountChange = (consumablesAmount: number) => {
        onUpdate(idx, { ...item, consumablesAmount });
    };

    // Для клиентов без брони (`bookingId` пустой) поддерживаем выбор нескольких услуг через чекбоксы.
    const isWalkIn = !item.bookingId;
    const selectedServiceNames = useMemo(() =>
        item.serviceName ? item.serviceName.split('+').map((name) => name.trim()).filter(Boolean) : [],
        [item.serviceName],
    );

    const toggleServiceForWalkIn = (label: string) => {
        if (!isWalkIn || !isOpen || isReadOnly) return;
        const nextNames = selectedServiceNames.includes(label)
            ? selectedServiceNames.filter((name) => name !== label)
            : [...selectedServiceNames, label];
        // One service of each name: the same name in two categories is one chip.
        const chosen = nextNames.flatMap((name) => serviceOptions.find((service) => getServiceName(service, locale) === name) ?? []);
        onUpdate(idx, { ...item, serviceName: nextNames.join(' + '), serviceAmount: servicesPrice(chosen) ?? item.serviceAmount });
    };

    // Обработка горячих клавиш
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Enter = Сохранить (только если форма открыта и не в режиме только чтения)
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                // Проверяем, что фокус не в textarea или другом элементе, где Enter имеет другое значение
                const target = e.target as HTMLElement;
                if (target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text')) {
                    // Если в текстовом поле, Enter работает как обычно
                    return;
                }
                
                // Предотвращаем стандартное поведение
                e.preventDefault();
                e.stopPropagation();
                
                // Сохраняем, если нет ошибок и форма открыта
                if (isOpen && !isReadOnly && !hasErrors && onSave) {
                    void onSave(idx);
                }
            }
            
            // Esc = Отмена
            if (e.key === 'Escape') {
                // Предотвращаем стандартное поведение
                e.preventDefault();
                e.stopPropagation();
                
                // Закрываем форму
                onCollapse(idx);
            }
        };

        // Добавляем обработчик только если форма открыта
        if (isOpen) {
            window.addEventListener('keydown', handleKeyDown);
            return () => {
                window.removeEventListener('keydown', handleKeyDown);
            };
        }
    }, [isOpen, isReadOnly, hasErrors, onSave, onCollapse, idx]);

    return (
        <div className="p-5 bg-[var(--surface-card)] rounded-xl border-2 border-[var(--border-default)] shadow-lg space-y-5">
            <div className="flex items-center justify-between pb-3 border-b-2 border-[var(--border-default)]">
                <div className="flex items-center gap-2">
                    <div className="w-1.5 h-1.5 rounded-full bg-[var(--ink-fill)]"></div>
                    <h3 className="text-base font-bold text-[var(--text-primary)]">
                        {t('staff.finance.clients.editing', 'Редактирование клиента')}
                    </h3>
                </div>
                <button
                    type="button"
                    className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] rounded-lg transition-colors"
                    onClick={() => onCollapse(idx)}
                    title={t('staff.finance.clients.collapse', 'Свернуть')}
                >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                </button>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Левая колонка */}
                <div className="space-y-4">
                    <div>
                        <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
                            {t('staff.finance.clients.client', 'Клиент')}
                            <span className="text-[var(--status-danger)] ml-1">*</span>
                            <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
                                ({t('staff.finance.clients.clientHint', 'обязательно, если не выбран из записей')})
                            </span>
                        </label>
                        <select
                            className={`w-full rounded-lg border-2 bg-[var(--surface-card)] px-3 py-2.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 transition-all shadow-sm hover:shadow ${
                                validationErrors.clientName
                                    ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-[var(--status-danger)]'
                                    : 'border-[var(--border-default)] focus:border-[var(--focus-ring)] focus:ring-[var(--focus-ring)]'
                            }`}
                            value={item.bookingId ?? ''}
                            onChange={(e) => handleBookingChange(e.target.value || null)}
                            disabled={!isOpen || isReadOnly || bookingLocked}
                            title={bookingLocked ? t('finance.bookingLocked', 'Запись уже сохранена в смене — её нельзя заменить') : undefined}
                        >
                            <option value="">{t('staff.finance.clients.selectFromBookings', 'Выберите клиента из записей...')}</option>
                            {bookings.map((b) => {
                                const servicesList = b.services
                                    ? Array.isArray(b.services)
                                        ? b.services
                                        : [b.services]
                                    : [];
                                const clientLabel = b.client_name || b.client_phone || t('staff.finance.clients.client', 'Клиент');
                                const serviceLabel =
                                    servicesList.length > 0
                                        ? servicesList.map((s) => getServiceName(s, locale)).join(' + ')
                                        : '';
                                const time = formatInTimeZone(new Date(b.start_at), tz, 'HH:mm');
                                return (
                                    <option key={b.id} value={b.id}>
                                        {clientLabel} - {serviceLabel} ({time})
                                    </option>
                                );
                            })}
                        </select>
                        {bookingLocked && (
                            <p className="mt-1 text-xs text-[var(--text-muted)]">
                                {t('finance.bookingLocked', 'Запись уже сохранена в смене — её нельзя заменить')}
                            </p>
                        )}
                        {!item.bookingId && (
                            <div className="mt-2">
                                <input
                                    type="text"
                                    className={`w-full rounded-lg border-2 bg-[var(--surface-card)] px-3 py-2.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 transition-all shadow-sm hover:shadow ${
                                        validationErrors.clientName
                                            ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-[var(--status-danger)]'
                                            : 'border-[var(--border-default)] focus:border-[var(--focus-ring)] focus:ring-[var(--focus-ring)]'
                                    }`}
                                    value={item.clientName || ''}
                                    onChange={(e) => onUpdate(idx, { ...item, clientName: e.target.value })}
                                    onBlur={() => handleBlur('clientName')}
                                    disabled={!isOpen || isReadOnly}
                                    placeholder={t('staff.finance.clients.clientPlaceholder', 'Введите имя клиента')}
                                    maxLength={200}
                                />
                                <p className="mt-1 text-xs text-[var(--text-muted)]">
                                    {t('staff.finance.clients.walkInHint', 'Имя формируется автоматически для клиентов «с улицы»')}
                                </p>
                            </div>
                        )}
                        {validationErrors.clientName && (
                            <p className="mt-1 text-xs text-[var(--status-danger-text)]">
                                {t(validationErrors.clientName)}
                            </p>
                        )}
                    </div>

                    {/* Для клиентов ИЗ ЗАПИСИ выбор услуг не нужен — они уже заданы в брони.
                        Блок ниже показывается только для клиентов "с улицы". */}
                    {isWalkIn && (
                        <div>
                            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
                                {t('staff.finance.clients.service', 'Услуга / комментарий')}
                                <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
                                    {t(
                                        'staff.finance.clients.serviceHintMulti',
                                        'отметьте одну или несколько услуг; они будут сохранены в одну строку',
                                    )}
                                </span>
                            </label>

                            {/* Чекбоксы для выбора нескольких услуг.
                                Используем только базовые услуги (без уже составленных "A + B"),
                                чтобы не дублировать комплекс как отдельный вариант. */}
                            <div className="space-y-2">
                                <div className="flex flex-wrap gap-2">
                                    {Array.from(
                                        new Set(
                                            serviceOptions
                                                .map((svc) => getServiceName(svc, locale))
                                                .filter((label) => label && !label.includes('+')),
                                        ),
                                    ).map((label) => {
                                        const checked = selectedServiceNames.includes(label);
                                        return (
                                            <label
                                                key={label}
                                                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs border cursor-pointer transition ${
                                                    checked
                                                        ? 'bg-[var(--ink-fill)] text-[var(--on-ink)] border-[var(--accent-primary)]'
                                                        : 'bg-[var(--surface-card)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[var(--border-strong)]'
                                                }`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    className="h-3 w-3 rounded border-[var(--border-default)] text-[var(--accent-text)] focus:ring-[var(--focus-ring)]"
                                                    checked={checked}
                                                    onChange={() => toggleServiceForWalkIn(label)}
                                                    disabled={!isOpen || isReadOnly}
                                                />
                                                <span>{label}</span>
                                            </label>
                                        );
                                    })}
                                </div>
                                        {item.serviceName && (
                                            <p className="text-[11px] text-[var(--text-muted)]">
                                                {t('staff.finance.clients.serviceSummary', 'Выбрано:')} {deduplicateServiceNameString(item.serviceName)}
                                            </p>
                                        )}
                            </div>
                            {validationErrors.serviceName && (
                                <p className="mt-1 text-xs text-[var(--status-danger)]">
                                    {t(validationErrors.serviceName)}
                                </p>
                            )}
                        </div>
                    )}
                </div>

                {/* Правая колонка */}
                <div className="space-y-4">
                    <div>
                        <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
                            {t('staff.finance.clients.servicePrice', 'Цена за услугу (сом)')}
                            <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
                                ({t('staff.finance.clients.amountHint', '0 - 100,000,000')})
                            </span>
                        </label>
                        <div className="relative">
                            <input
                                type="number"
                                min={0}
                                max={100000000}
                                step="50"
                                placeholder="0"
                                className={`w-full rounded-lg border-2 bg-[var(--surface-card)] px-3 py-2.5 pr-12 text-sm text-right font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 transition-all shadow-sm hover:shadow ${
                                    validationErrors.serviceAmount
                                        ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-[var(--status-danger)]'
                                        : 'border-[var(--border-default)] focus:border-[var(--focus-ring)] focus:ring-[var(--focus-ring)]'
                                }`}
                                value={item.serviceAmount || ''}
                                onChange={(e) => handleServiceAmountChange(Number(e.target.value || 0))}
                                onBlur={() => handleBlur('serviceAmount')}
                                disabled={!isOpen || isReadOnly}
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--text-muted)]">
                                {t('staff.finance.shift.som', 'сом')}
                            </span>
                        </div>
                    </div>

                    <div>
                        <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
                            {t('staff.finance.clients.consumablesAmount', 'Расходники (сом)')}
                            <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
                                ({t('staff.finance.clients.amountHint', '0 - 100,000,000')})
                            </span>
                        </label>
                        <div className="relative">
                            <input
                                type="number"
                                min={0}
                                max={100000000}
                                step="10"
                                placeholder="0"
                                className={`w-full rounded-lg border-2 bg-[var(--surface-card)] px-3 py-2.5 pr-12 text-sm text-right font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 transition-all shadow-sm hover:shadow ${
                                    validationErrors.consumablesAmount
                                        ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-[var(--status-danger)]'
                                        : 'border-[var(--border-default)] focus:border-[var(--status-warning)] focus:ring-[var(--status-warning)]'
                                }`}
                                value={item.consumablesAmount || ''}
                                onChange={(e) => handleConsumablesAmountChange(Number(e.target.value || 0))}
                                onBlur={() => handleBlur('consumablesAmount')}
                                disabled={!isOpen || isReadOnly}
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--text-muted)]">
                                {t('staff.finance.shift.som', 'сом')}
                            </span>
                        </div>
                        {validationErrors.consumablesAmount && (
                            <p className="mt-1 text-xs text-[var(--status-danger-text)]">
                                {t(validationErrors.consumablesAmount)}
                            </p>
                        )}
                    </div>

                    <div>
                        <label htmlFor={`shift-item-payment-${idx}`} className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
                            {t('finance.payment.method', 'Способ оплаты')}
                        </label>
                        {paymentMethod === 'package' ? (
                            <p id={`shift-item-payment-${idx}`} className="rounded-lg border-2 border-[var(--border-subtle)] px-3 py-2.5 text-sm font-medium text-[var(--text-secondary)]">
                                {t('finance.payment.package', 'Пакет')}
                            </p>
                        ) : (
                            <select
                                id={`shift-item-payment-${idx}`}
                                className="w-full rounded-lg border-2 border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:border-[var(--focus-ring)] focus:ring-[var(--focus-ring)]"
                                value={paymentMethod}
                                onChange={(e) => onUpdate(idx, { ...item, paymentMethod: e.target.value as typeof MANUAL_PAYMENT_METHODS[number] })}
                                disabled={!isOpen || isReadOnly}
                            >
                                {MANUAL_PAYMENT_METHODS.map((method) => (
                                    <option key={method} value={method}>{tr(`finance.payment.${method}`, method)}</option>
                                ))}
                            </select>
                        )}
                    </div>

                    <div>
                        <label htmlFor={`shift-item-tip-${idx}`} className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">
                            {t('finance.tips', 'Чаевые')}
                            <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">
                                ({t('finance.tipHint', '100% мастеру, не входит в выручку')})
                            </span>
                        </label>
                        <input
                            id={`shift-item-tip-${idx}`}
                            type="number"
                            min={0}
                            max={100000000}
                            step="10"
                            placeholder="0"
                            className="w-full rounded-lg border-2 border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2.5 text-sm text-right font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:border-[var(--status-success)] focus:ring-[var(--status-success)]"
                            value={item.tipAmount || ''}
                            onChange={(e) => onUpdate(idx, { ...item, tipAmount: Math.max(0, Number(e.target.value || 0)) })}
                            disabled={!isOpen || isReadOnly}
                        />
                    </div>

                    {isOpen && !isReadOnly ? <LineCertificate item={item} idx={idx} disabled={isSaving} /> : null}

                    {benefitLabel && (
                        // R11 + visit packages fix pack: «Скидка по клубной карте «План»», «Визит по пакету «План»» or a promotion.
                        <p className="text-xs text-[var(--text-secondary)]" data-testid="shift-item-discount">
                            {benefitLabel}
                        </p>
                    )}
                    {isOpen && !isReadOnly && !item.id && item.bookingId && (
                        // R11: a booking line not saved yet shows the catalog price; the benefit is computed on save.
                        <p className="text-xs text-[var(--text-muted)]" data-testid="shift-item-benefit-on-save">
                            {t('finance.benefitOnSave', 'Скидку по акции или карте, если она положена, система посчитает при сохранении')}
                        </p>
                    )}
                </div>
            </div>
            
            {/* Общее сообщение об ошибках валидации — показываем все текущие ошибки, чтобы пользователь видел, что исправить */}
            {hasErrors && (
                <AlertBanner
                    // A line just added is not a mistake yet: the same list says what to fill in.
                    variant={touchedFields.size > 0 ? 'danger' : 'info'}
                    title={touchedFields.size > 0 ? t('staff.finance.validation.errors', 'Обнаружены ошибки валидации') : undefined}
                    message={errorMessagesForSummary.map((key) => t(key)).join(' • ')}
                    compact
                    className="mt-4"
                />
            )}
            
            {isOpen && !isReadOnly && (
                <div className="flex items-center justify-end gap-3 pt-4 border-t-2 border-[var(--border-default)]">
                    <button
                        type="button"
                        className="px-5 py-2.5 text-sm font-semibold text-[var(--text-secondary)] bg-[var(--surface-card)] border-2 border-[var(--border-default)] rounded-lg hover:bg-[var(--surface-raised)] hover:border-[var(--border-strong)] transition-all shadow-sm hover:shadow"
                        onClick={() => onCollapse(idx)}
                    >
                        {t('staff.finance.clients.cancel', 'Отмена')}
                    </button>
                    <button
                        type="button"
                        disabled={hasErrors || isSaving}
                        className={`px-5 py-2.5 text-sm font-semibold rounded-lg shadow-md transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 transform ${
                            hasErrors || isSaving
                                ? 'text-[var(--text-muted)] bg-[var(--border-default)] cursor-not-allowed'
                                : 'text-[var(--on-ink)] bg-[var(--ink-fill)] hover:bg-[var(--ink-fill-pressed)] hover:shadow-lg focus:ring-[var(--focus-ring)] hover:scale-105'
                        }`}
                        onClick={() => {
                            if (hasErrors || isSaving) {
                                return; // Не сохраняем при наличии ошибок или во время сохранения
                            }
                            if (onSave) {
                                void onSave(idx);
                            } else {
                                onCollapse(idx);
                            }
                        }}
                    >
                        {isSaving 
                            ? t('staff.finance.clients.saving', 'Сохранение...')
                            : t('staff.finance.clients.save', 'Сохранить')
                        }
                    </button>
                </div>
            )}
        </div>
    );
}

/**
 * Оптимизированный компонент формы редактирования клиента
 * Мемоизирован для предотвращения лишних ре-рендеров при изменении других элементов списка
 */
export const ClientEditForm = memo(ClientEditFormInner, (prevProps: ClientEditFormProps, nextProps: ClientEditFormProps) => {
    // Сравниваем только те пропсы, которые влияют на рендер
    // Для ClientEditForm важно сравнивать item более детально, так как форма может быть открыта
    return (
        prevProps.item.id === nextProps.item.id &&
        prevProps.item.clientName === nextProps.item.clientName &&
        prevProps.item.serviceName === nextProps.item.serviceName &&
        prevProps.item.serviceAmount === nextProps.item.serviceAmount &&
        prevProps.item.consumablesAmount === nextProps.item.consumablesAmount &&
        prevProps.item.bookingId === nextProps.item.bookingId &&
        prevProps.item.paymentMethod === nextProps.item.paymentMethod &&
        prevProps.item.tipAmount === nextProps.item.tipAmount &&
        prevProps.item.discountAmount === nextProps.item.discountAmount &&
        prevProps.item.discountSource === nextProps.item.discountSource &&
        prevProps.item.benefitKind === nextProps.item.benefitKind &&
        prevProps.item.benefitName === nextProps.item.benefitName &&
        prevProps.item.packageAmount === nextProps.item.packageAmount &&
        prevProps.item.certificateId === nextProps.item.certificateId &&
        prevProps.item.certificateAmount === nextProps.item.certificateAmount &&
        prevProps.item.createdAt === nextProps.item.createdAt &&
        prevProps.idx === nextProps.idx &&
        prevProps.isOpen === nextProps.isOpen &&
        prevProps.isReadOnly === nextProps.isReadOnly &&
        prevProps.isSaving === nextProps.isSaving &&
        // allItems, bookings, serviceOptions могут изменяться, но это редко
        // onUpdate, onSave, onCollapse должны быть стабильными функциями из useCallback
        prevProps.allItems.length === nextProps.allItems.length &&
        prevProps.bookings.length === nextProps.bookings.length &&
        prevProps.serviceOptions.length === nextProps.serviceOptions.length
    );
});



