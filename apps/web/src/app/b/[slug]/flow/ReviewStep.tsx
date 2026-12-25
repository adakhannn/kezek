'use client';

import { CLIENT_NOTE_MAX, PERSON_NAME_MAX } from '@core-domain/booking';
import { useId, type ReactNode, type RefObject } from 'react';

import type { ClientPhoneField } from '../hooks/useClientPhone';
import type { Promotion, Service, Staff } from '../types';

import { durationLabel, priceLabel, type FlowLocale } from './bookingFormat';

import { Input } from '@/components/ui/Input';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { PhoneField } from '@/components/ui/PhoneField';
import { formatStaffName, getServiceName } from '@/lib/i18nHelpers';
import { promotionLine } from '@/lib/promotionCondition';

/** The booking is for someone else: their name as typed. Null = the client comes. */
export type Visitor = { name: string; error: string | null } | null;

type T = (key: string, fallback?: string) => string;

type ReviewStepProps = {
    when: string;
    services: Service[];
    totalDuration: number;
    priceFrom: number;
    priceTo: number;
    /** The master who serves the chosen time (for «Любой мастер», the one of the slot). */
    master: Staff | null;
    salonName: string;
    branchName: string | null;
    branchAddress: string | null;
    /** «Изменить» on «Где» only when there is a branch to change to. */
    canChangeBranch: boolean;
    onChange: (row: 'when' | 'service' | 'master' | 'where') => void;
    /** «Кто придёт»: only with an account, a guest gives the visitor's name as their own. */
    visitor?: Visitor;
    onVisitorChange?: (name: string | null) => void;
    /** Asked only of a client with an account and without a number: the salon would have nobody to call. */
    phone?: ClientPhoneField | null;
    phoneInput?: RefObject<HTMLInputElement | null>;
    /** «Пожелание», for a client and for a guest: the text as typed; null = the field is closed. */
    clientNote?: string | null;
    onClientNoteChange?: (note: string | null) => void;
    promotions: Promotion[];
    /** A guest is told to sign in: promotions apply only to clients with an account (R9). */
    signedIn?: boolean;
    /** A guest learns that sign-in or guest details come after «Записаться». */
    guestNote: string | null;
    locale: FlowLocale;
    t: T;
};

/** The branch promotion as the client reads it (R9): the title with its condition; null for one not shown. */
export function promotionText(promotion: Promotion, t: T, locale: FlowLocale = 'ru'): string | null {
    return promotionLine(promotion, t, locale);
}

function Row({ icon, label, children, change, changeWord, onChange, testId }: {
    icon: ReactNode;
    label: string;
    children: ReactNode;
    change?: string;
    changeWord?: string;
    onChange?: () => void;
    testId: string;
}) {
    return (
        <div className="flex items-start gap-3 px-4 py-3" data-testid={testId}>
            <span aria-hidden="true" className="mt-0.5 inline-flex h-5 w-5 shrink-0 text-[var(--text-secondary)]">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">{icon}</svg>
            </span>
            <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">{label}</p>
                <div className="mt-0.5 text-[15px] leading-5 text-[var(--text-primary)]">{children}</div>
            </div>
            {onChange && change ? (
                <button
                    type="button"
                    onClick={onChange}
                    aria-label={change}
                    className="-my-1 -mr-2 inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-control)] px-2 text-sm font-semibold text-[var(--accent-text)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                    {/* The visible word is short; the label names the row for screen readers. */}
                    <span aria-hidden="true">{changeWord}</span>
                </button>
            ) : null}
        </div>
    );
}

/**
 * Step «Проверка» (direction C §5.4), the only confirmation: one card Когда / Услуга / Мастер / Где
 * with «Изменить» on each row (Когда, Мастер and Где open «Время», Услуга the salon page), the price with «Оплата в салоне после визита», the branch promotions
 * and, for a guest, what comes after «Записаться». A client without a number gives one here, and whoever books may add a wish.
 * No dialog follows it.
 */
export function ReviewStep({
    when, services, totalDuration, priceFrom, priceTo, master, salonName, branchName, branchAddress, canChangeBranch,
    onChange, visitor = null, onVisitorChange, phone = null, phoneInput, clientNote = null, onClientNoteChange, promotions, signedIn = true,
    guestNote, locale, t,
}: ReviewStepProps) {
    const noteId = useId();
    const promotionLines = promotions
        .map((promotion) => ({ id: promotion.id, text: promotionText(promotion, t, locale) }))
        .filter((line): line is { id: string; text: string } => Boolean(line.text));
    const change = (item: string) => t('booking.review.changeLabel', 'Изменить: {item}').replace('{item}', item);
    const changeWord = t('booking.review.change', 'Изменить');
    const whenLabel = t('booking.review.when', 'Когда');
    const serviceLabel = services.length > 1 ? t('booking.review.services', 'Услуги') : t('booking.review.service', 'Услуга');
    const masterLabel = t('booking.review.master', 'Мастер');
    const whereLabel = t('booking.review.where', 'Где');
    const price = priceLabel(priceFrom, priceTo, t);

    return (
        <div className="space-y-4">
            <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]" data-testid="booking-review">
                <Row
                    testId="review-when"
                    label={whenLabel}
                    change={change(whenLabel)}
                    changeWord={changeWord}
                    onChange={() => onChange('when')}
                    icon={<path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z" />}
                >
                    <span className="kz-type-time kz-tabular" data-testid="review-when-value">{when}</span>
                </Row>
                <Row
                    testId="review-service"
                    label={serviceLabel}
                    change={change(serviceLabel)}
                    changeWord={changeWord}
                    onChange={() => onChange('service')}
                    icon={<path strokeLinecap="round" strokeLinejoin="round" d="M14.1 9.9L20 4M8 12a3 3 0 100-6 3 3 0 000 6zm0 0l12 8M8 12a3 3 0 100 6 3 3 0 000-6z" />}
                >
                    <span className="block">{services.map((service) => getServiceName(service, locale)).join(', ')}</span>
                    <span className="kz-tabular block text-sm text-[var(--text-secondary)]">{durationLabel(totalDuration, t)}</span>
                </Row>
                <Row
                    testId="review-master"
                    label={masterLabel}
                    change={change(masterLabel)}
                    changeWord={changeWord}
                    onChange={() => onChange('master')}
                    icon={<path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />}
                >
                    {master ? (
                        <span className="flex items-center gap-2">
                            <PersonAvatar name={master.full_name} avatarUrl={master.avatar_url} size="sm" />
                            <span className="min-w-0 truncate">{formatStaffName(master.full_name, locale)}</span>
                        </span>
                    ) : t('booking.step3.anyMaster', 'Любой мастер')}
                </Row>
                <Row
                    testId="review-where"
                    label={whereLabel}
                    change={canChangeBranch ? change(whereLabel) : undefined}
                    changeWord={changeWord}
                    onChange={canChangeBranch ? () => onChange('where') : undefined}
                    icon={<path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-7-6.2-7-11a7 7 0 1114 0c0 4.8-7 11-7 11zm0-8.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />}
                >
                    <span className="block">{[salonName, branchName].filter(Boolean).join(' · ')}</span>
                    {branchAddress ? <span className="block text-sm text-[var(--text-secondary)]">{branchAddress}</span> : null}
                </Row>
                {signedIn && onVisitorChange ? (
                    <Row
                        testId="review-visitor"
                        label={t('booking.review.visitor', 'Кто придёт')}
                        change={visitor ? t('booking.review.visitorMe', 'Приду я') : t('booking.review.visitorOtherLabel', 'Записать другого человека')}
                        changeWord={visitor ? t('booking.review.visitorMe', 'Приду я') : t('booking.review.visitorSomeone', 'Другой человек')}
                        onChange={() => onVisitorChange(visitor ? null : '')}
                        icon={<path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-1a4 4 0 00-5-3.9M9 12a4 4 0 100-8 4 4 0 000 8zm7-7.7a4 4 0 010 7.4M2 20v-1a5 5 0 015-5h4a5 5 0 015 5v1H2z" />}
                    >
                        {visitor ? t('booking.review.visitorSomeone', 'Другой человек') : t('booking.review.visitorYou', 'Вы')}
                    </Row>
                ) : null}
                {signedIn && onVisitorChange && visitor ? (
                    <div className="px-4 py-3">
                        <Input
                            label={t('booking.review.visitorName', 'Имя того, кто придёт')}
                            value={visitor.name}
                            onChange={(event) => onVisitorChange(event.target.value)}
                            error={visitor.error ?? undefined}
                            helperText={t('booking.review.visitorHint', 'Имя увидит салон. Сообщения о записи придут вам, отменить и перенести её сможете тоже вы.')}
                            maxLength={PERSON_NAME_MAX}
                            autoComplete="off"
                            autoFocus
                            data-testid="booking-visitor-name"
                        />
                    </div>
                ) : null}
                {signedIn && phone ? (
                    <div className="px-4 py-3">
                        <PhoneField
                            ref={phoneInput}
                            label={t('booking.review.phone')}
                            value={phone.value}
                            onChange={phone.onChange}
                            error={phone.error ?? undefined}
                            helperText={t('booking.review.phoneHint')}
                            data-testid="booking-client-phone"
                        />
                    </div>
                ) : null}
                {onClientNoteChange ? (
                    <Row
                        testId="review-note"
                        label={t('booking.review.note', 'Пожелание')}
                        change={clientNote === null ? t('booking.review.noteAddLabel', 'Добавить пожелание') : t('booking.review.noteRemoveLabel', 'Убрать пожелание')}
                        changeWord={clientNote === null ? t('booking.review.noteAdd', 'Добавить') : t('booking.review.noteRemove', 'Убрать')}
                        onChange={() => onClientNoteChange(clientNote === null ? '' : null)}
                        icon={<path strokeLinecap="round" strokeLinejoin="round" d="M8 9h8m-8 4h5m8-1a8 8 0 01-8 8H4l1.8-3.2A8 8 0 1121 12z" />}
                    >
                        <span id={`${noteId}-hint`} className="block text-sm text-[var(--text-secondary)]">
                            {clientNote === null ? t('booking.review.noteNone', 'Без пожеланий') : t('booking.review.noteHint')}
                        </span>
                    </Row>
                ) : null}
                {onClientNoteChange && clientNote !== null ? (
                    <div className="px-4 py-3">
                        <textarea
                            value={clientNote}
                            onChange={(event) => onClientNoteChange(event.target.value)}
                            rows={3}
                            maxLength={CLIENT_NOTE_MAX}
                            placeholder={t('booking.review.notePlaceholder')}
                            aria-label={t('booking.review.note', 'Пожелание')}
                            aria-describedby={`${noteId}-hint`}
                            autoFocus={clientNote === ''}
                            className="motion-interactive block w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] hover:border-[var(--border-strong)] focus:border-[var(--focus-ring)] focus:outline-none focus:ring-0 sm:text-sm"
                            data-testid="booking-client-note"
                        />
                    </div>
                ) : null}
            </div>

            {price ? (
                <div className="space-y-1 px-1">
                    <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[15px] text-[var(--text-secondary)]">{t('booking.review.price', 'Стоимость')}</span>
                        <span className="kz-tabular text-[15px] font-semibold text-[var(--text-primary)]" data-testid="final-price">{price}</span>
                    </div>
                    <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">
                        {[t('booking.review.payAtSalon', 'Оплата на месте после визита'), priceTo > priceFrom ? t('booking.review.priceRange') : null].filter(Boolean).join('. ')}
                    </p>
                </div>
            ) : null}

            {promotionLines.length > 0 ? (
                // R9: an honest info block, never a promise: the discount is decided when the visit is paid.
                <section className="rounded-[var(--radius-card)] border border-[var(--status-info)]/20 bg-[var(--status-info-soft)] px-4 py-3" data-testid="booking-promotions">
                    <p className="text-[13px] font-semibold leading-[18px] text-[var(--status-info)]">
                        {t('promotion.confirm.title', 'Акции филиала')}
                    </p>
                    <ul className="mt-1 space-y-0.5">
                        {promotionLines.map((line) => (
                            <li key={line.id} className="text-sm leading-5 text-[var(--text-primary)]">{line.text}</li>
                        ))}
                    </ul>
                    <p className="mt-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                        {t('promotion.confirm.note')}
                    </p>
                    {!signedIn ? (
                        <p className="mt-1 text-[13px] font-medium leading-[18px] text-[var(--text-primary)]" data-testid="booking-promotions-guest">
                            {t('promotion.confirm.guest', 'Войдите, чтобы получить скидку по акции')}
                        </p>
                    ) : null}
                </section>
            ) : null}

            {/* A guest has no page of their bookings: theirs is said after «Записаться». */}
            {guestNote || signedIn ? (
                <p className="px-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">{guestNote ?? t('booking.review.changeable')}</p>
            ) : null}
        </div>
    );
}
