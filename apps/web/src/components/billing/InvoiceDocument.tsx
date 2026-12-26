'use client';

import { QRCodeSVG } from 'qrcode.react';
import type { ReactNode } from 'react';

import { InvoiceStatusBadge, PaymentStatusBadge } from './BillingStatusBadges';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { formatBillingDate, formatBillingDay, formatTyiyn, taxWording } from '@/lib/billing/billingFormat';
import type {
    BillingBuyer,
    BillingInvoiceFull,
    BillingInvoiceSummary,
    BillingPayment,
    BillingSeller,
    PaymentInstructions,
} from '@/lib/billing/billingTypes';

type T = (key: string, fallback?: string) => string;

export function cycleLabel(cycle: string | null | undefined, t: T): string {
    if (cycle === 'year') return t('billing.cycle.year', 'Год');
    if (cycle === 'month') return t('billing.cycle.month', 'Месяц');
    return '';
}

export function periodKindLabel(kind: string, t: T): string {
    if (kind === 'renewal') return t('billing.invoice.kind.renewal', 'Продление');
    if (kind === 'upgrade') return t('billing.invoice.kind.upgrade', 'Повышение тарифа');
    return t('billing.invoice.kind.new', 'Подключение тарифа');
}

export function paymentMethodLabel(method: string, t: T): string {
    if (method === 'qr') return t('billing.payment.method.qr', 'QR-код');
    if (method === 'bank_transfer') return t('billing.payment.method.bankTransfer', 'Банковский перевод');
    if (method === 'card') return t('billing.payment.method.card', 'Карта');
    return method;
}

/** «Оплата по счёту № KZ-2026-000001 за тариф «Команда»» — the payment purpose the owner copies. */
export function paymentPurpose(number: string, planName: string, t: T): string {
    return t('billing.invoice.purposeText', 'Оплата по счёту № {number}, тариф «{plan}»')
        .replace('{number}', number)
        .replace('{plan}', planName);
}

function Row({ label, children }: { label: string; children: ReactNode }) {
    if (children === null || children === undefined || children === '') return null;
    return (
        <div className="grid grid-cols-1 gap-0.5 py-1.5 sm:grid-cols-[minmax(0,9rem)_1fr] sm:gap-3">
            <dt className="type-caption text-[var(--text-muted)]">{label}</dt>
            <dd className="type-body min-w-0 break-words text-[var(--text-primary)]">{children}</dd>
        </div>
    );
}

function PartyBlock({ title, party, kind }: { title: string; party: BillingSeller | BillingBuyer | null; kind: 'seller' | 'buyer' }) {
    const { t } = useLanguage();
    const record = (party ?? {}) as Record<string, string | null | undefined>;
    const name = kind === 'seller' ? record.name : record.legal_name;
    return (
        <section className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4 print:border-gray-400">
            <h3 className="type-label mb-2 text-[var(--text-secondary)]">{title}</h3>
            <dl>
                <Row label={t('billing.party.name', 'Наименование')}>{name || '—'}</Row>
                <Row label={t('billing.party.inn', 'ИНН')}>{record.inn}</Row>
                <Row label={t('billing.party.address', 'Адрес')}>{record.address}</Row>
                {kind === 'seller' ? (
                    <>
                        <Row label={t('billing.party.bank', 'Банк')}>{record.bank_name}</Row>
                        <Row label={t('billing.party.bik', 'БИК')}>{record.bik}</Row>
                        <Row label={t('billing.party.account', 'Расчётный счёт')}>{record.account}</Row>
                        <Row label={t('billing.party.phone', 'Телефон')}>{record.phone}</Row>
                        <Row label={t('billing.party.email', 'E-mail')}>{record.email}</Row>
                    </>
                ) : null}
            </dl>
        </section>
    );
}

/** Bank details, QR and the payment purpose of an open invoice. */
export function PaymentInstructionsBlock({ instructions, number, planName }: { instructions: PaymentInstructions; number: string; planName: string }) {
    const { t } = useLanguage();
    const purpose = paymentPurpose(number, planName, t);
    const qrLink = instructions.qr_payload && /^https?:\/\//i.test(instructions.qr_payload) ? instructions.qr_payload : null;
    return (
        <section className="rounded-[var(--radius-md)] border border-[color:color-mix(in_srgb,var(--accent-primary)_35%,var(--border-subtle))] bg-[color:color-mix(in_srgb,var(--accent-primary)_6%,transparent)] p-4 print:border-gray-400 print:bg-transparent" data-testid="payment-instructions">
            <h3 className="type-label mb-2 text-[var(--text-primary)]">{t('billing.instructions.title', 'Как оплатить')}</h3>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <dl className="min-w-0 flex-1">
                    <Row label={t('billing.instructions.recipient', 'Получатель')}>{instructions.name}</Row>
                    <Row label={t('billing.party.inn', 'ИНН')}>{instructions.inn}</Row>
                    <Row label={t('billing.party.bank', 'Банк')}>{instructions.bank_name}</Row>
                    <Row label={t('billing.party.bik', 'БИК')}>{instructions.bik}</Row>
                    <Row label={t('billing.party.account', 'Расчётный счёт')}>{instructions.account}</Row>
                    <Row label={t('billing.instructions.purpose', 'Назначение платежа')}>
                        <span className="font-medium">{purpose}</span>
                    </Row>
                    {instructions.qr_payload && !qrLink ? (
                        <Row label={t('billing.instructions.qrText', 'Данные QR')}>
                            <span className="break-all font-mono text-xs">{instructions.qr_payload}</span>
                        </Row>
                    ) : null}
                    {qrLink ? (
                        <Row label={t('billing.instructions.qrLink', 'Ссылка на оплату')}>
                            <a href={qrLink} target="_blank" rel="noopener noreferrer" className="break-all text-[var(--accent-primary)] underline">
                                {qrLink}
                            </a>
                        </Row>
                    ) : null}
                    <Row label={t('billing.party.phone', 'Телефон')}>{instructions.phone}</Row>
                </dl>
                {instructions.qr_image_url || instructions.qr_payload ? (
                    <div className="flex shrink-0 flex-col items-center gap-2">
                        {instructions.qr_image_url ? (
                            // eslint-disable-next-line @next/next/no-img-element -- the seller's own QR image, any host (CSP img-src https:)
                            <img src={instructions.qr_image_url} alt={t('billing.instructions.qrAlt', 'QR-код для оплаты')} className="h-44 w-44 rounded-[var(--radius-md)] bg-white object-contain p-2" />
                        ) : (
                            <div className="rounded-[var(--radius-md)] bg-white p-3">
                                <QRCodeSVG value={instructions.qr_payload as string} size={160} aria-label={t('billing.instructions.qrAlt', 'QR-код для оплаты')} />
                            </div>
                        )}
                        <p className="type-caption max-w-[11rem] text-center text-[var(--text-muted)]">
                            {t('billing.instructions.qrHint', 'Отсканируйте в приложении банка и укажите назначение платежа.')}
                        </p>
                    </div>
                ) : null}
            </div>
        </section>
    );
}

/** The amounts block: price, discount, total and the tax line of the invoice. */
export function InvoiceAmounts({ invoice }: { invoice: BillingInvoiceSummary }) {
    const { t, locale } = useLanguage();
    return (
        <dl className="divide-y divide-[var(--border-subtle)]">
            <Row label={t('billing.invoice.price', 'Цена')}>{formatTyiyn(invoice.price_tyiyn, locale, t)}</Row>
            {invoice.discount_tyiyn > 0 ? (
                <Row label={t('billing.invoice.discount', 'Скидка')}>
                    {`− ${formatTyiyn(invoice.discount_tyiyn, locale, t)}${invoice.promo_code ? ` (${invoice.promo_code})` : ''}`}
                </Row>
            ) : null}
            <Row label={t('billing.invoice.total', 'Итого к оплате')}>
                <span className="text-lg font-semibold">{formatTyiyn(invoice.total_tyiyn, locale, t)}</span>
            </Row>
            <Row label={t('billing.invoice.tax', 'Налоги')}>
                {taxWording(invoice.tax_line, t)}
                {invoice.tax_line?.mode === 'vat_included' ? (
                    <span className="type-caption block text-[var(--text-muted)]">
                        {t('billing.invoice.taxAmounts', 'В том числе НДС {vat}, НсП {salesTax}')
                            .replace('{vat}', formatTyiyn(invoice.tax_line.vat_tyiyn ?? 0, locale, t))
                            .replace('{salesTax}', formatTyiyn(invoice.tax_line.sales_tax_tyiyn ?? 0, locale, t))}
                    </span>
                ) : null}
            </Row>
        </dl>
    );
}

/** One payment of an invoice: status, pending note or rejection reason. */
export function PaymentLine({ payment }: { payment: BillingPayment }) {
    const { t, locale } = useLanguage();
    return (
        <li className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3" data-testid="invoice-payment">
            <div className="flex flex-wrap items-center gap-2">
                <PaymentStatusBadge status={payment.status} />
                <span className="type-body text-[var(--text-primary)]">{formatTyiyn(payment.amount_tyiyn, locale, t)}</span>
                <span className="type-caption text-[var(--text-muted)]">
                    {`${paymentMethodLabel(payment.method, t)} · ${formatBillingDay(payment.paid_on, locale)}`}
                </span>
            </div>
            {payment.bank_reference ? (
                <p className="type-caption mt-1 text-[var(--text-secondary)]">
                    {t('billing.payment.reference', 'Номер операции: {reference}').replace('{reference}', payment.bank_reference)}
                </p>
            ) : null}
            {payment.status === 'pending' ? (
                <p className="type-caption mt-1 text-[var(--status-warning)]">
                    {t('billing.payment.pendingNote', 'Ожидает подтверждения (до 1 рабочего дня).')}
                </p>
            ) : null}
            {payment.status === 'rejected' && payment.reject_reason ? (
                <p className="type-caption mt-1 text-[var(--status-danger)]">
                    {t('billing.payment.rejectedReason', 'Отклонена: {reason}').replace('{reason}', payment.reject_reason)}
                </p>
            ) : null}
        </li>
    );
}

/**
 * The invoice as a document: number, dates, seller and buyer as issued, plan and period, amounts,
 * tax line, payment instructions while it is open, status and payments. Used on the printable page
 * and right after an invoice is issued.
 */
export function InvoiceDocument({
    invoice,
    planName,
    payments,
    instructions,
    footer,
}: {
    invoice: BillingInvoiceFull;
    planName: string;
    payments: BillingPayment[];
    instructions: PaymentInstructions | null;
    footer?: ReactNode;
}) {
    const { t, locale } = useLanguage();
    return (
        <article className="space-y-5" data-testid="invoice-document">
            <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <h2 className="type-page-title text-[var(--text-primary)]">
                        {t('billing.invoice.title', 'Счёт № {number}').replace('{number}', invoice.number)}
                    </h2>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {t('billing.invoice.issuedOn', 'Выставлен {date}').replace('{date}', formatBillingDate(invoice.issued_at, locale))}
                    </p>
                </div>
                <InvoiceStatusBadge status={invoice.status} />
            </header>

            <div className="grid gap-4 md:grid-cols-2">
                <PartyBlock title={t('billing.invoice.seller', 'Продавец')} party={invoice.seller} kind="seller" />
                <PartyBlock title={t('billing.invoice.buyer', 'Покупатель')} party={invoice.buyer} kind="buyer" />
            </div>

            <section className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4 print:border-gray-400">
                <dl className="divide-y divide-[var(--border-subtle)]">
                    <Row label={t('billing.invoice.service', 'Услуга')}>
                        {t('billing.invoice.serviceText', 'Доступ к сервису Kelchi, тариф «{plan}»').replace('{plan}', planName)}
                    </Row>
                    <Row label={t('billing.invoice.kind', 'Вид')}>{periodKindLabel(invoice.period_kind, t)}</Row>
                    <Row label={t('billing.invoice.cycle', 'Период оплаты')}>{cycleLabel(invoice.billing_cycle, t)}</Row>
                    <Row label={t('billing.invoice.period', 'Оплаченный период')}>
                        {invoice.period_start && invoice.period_end
                            ? `${formatBillingDate(invoice.period_start, locale)} – ${formatBillingDate(invoice.period_end, locale)}`
                            : t('billing.invoice.periodAfterPayment', 'Начнётся после подтверждения оплаты')}
                    </Row>
                    {invoice.status === 'issued' && invoice.due_at ? (
                        <Row label={t('billing.invoice.dueAt', 'Оплатить до')}>{formatBillingDate(invoice.due_at, locale)}</Row>
                    ) : null}
                    {invoice.paid_at ? <Row label={t('billing.invoice.paidAt', 'Оплачен')}>{formatBillingDate(invoice.paid_at, locale)}</Row> : null}
                    {invoice.status === 'void' && invoice.void_reason ? (
                        <Row label={t('billing.invoice.voidReason', 'Причина отмены')}>{invoice.void_reason}</Row>
                    ) : null}
                    {invoice.offer_version ? <Row label={t('billing.invoice.offerVersion', 'Версия оферты')}>{invoice.offer_version}</Row> : null}
                    {invoice.esf_number ? <Row label={t('billing.invoice.esf', 'Номер ЭСФ')}>{invoice.esf_number}</Row> : null}
                </dl>
                <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                    <InvoiceAmounts invoice={invoice} />
                </div>
            </section>

            {invoice.status === 'issued' && instructions ? (
                <PaymentInstructionsBlock instructions={instructions} number={invoice.number} planName={planName} />
            ) : null}

            {payments.length > 0 ? (
                <section>
                    <h3 className="type-label mb-2 text-[var(--text-secondary)]">{t('billing.invoice.payments', 'Сообщения об оплате')}</h3>
                    <ul className="space-y-2">
                        {payments.map(payment => <PaymentLine key={payment.id} payment={payment} />)}
                    </ul>
                </section>
            ) : null}
            {footer}
        </article>
    );
}
