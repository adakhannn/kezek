/**
 * Client checks of the «Я оплатил» form, the same rules as POST
 * /api/dashboard/billing/invoices/[id]/report-payment (reportPaymentSchema, receiptKind): the server
 * checks again (the receipt type by its first bytes).
 */

export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export const RECEIPT_ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf';

export type ReportPaymentValues = {
    method: 'qr' | 'bank_transfer';
    paid_on: string;
    bank_reference: string;
    payer_name: string;
    payer_inn: string;
};

/** Field → dictionary key of the problem. */
export type ReportPaymentErrors = Partial<Record<keyof ReportPaymentValues | 'receipt' | 'evidence', string>>;

const RECEIPT_EXTENSIONS = /\.(jpe?g|png|webp|pdf)$/i;

export function receiptProblem(file: { name: string; size: number; type: string } | null): string | null {
    if (!file) return null;
    if (file.size > RECEIPT_MAX_BYTES) return 'billing.report.error.receiptSize';
    const typeOk = (RECEIPT_TYPES as readonly string[]).includes(file.type) || (!file.type && RECEIPT_EXTENSIONS.test(file.name));
    if (!typeOk) return 'billing.report.error.receiptType';
    return null;
}

/**
 * The problems of the form, as dictionary keys; empty when it can be sent. `today` and `issuedOn`
 * are YYYY-MM-DD days of the business calendar (the server allows the issue day − 1 .. today).
 */
export function validateReportPayment(
    values: ReportPaymentValues,
    receipt: { name: string; size: number; type: string } | null,
    days: { today: string; issuedOn?: string | null },
): ReportPaymentErrors {
    const errors: ReportPaymentErrors = {};
    if (values.method !== 'qr' && values.method !== 'bank_transfer') errors.method = 'billing.report.error.method';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.paid_on)) {
        errors.paid_on = 'billing.report.error.dateRequired';
    } else if (values.paid_on > days.today) {
        errors.paid_on = 'billing.report.error.dateFuture';
    } else if (days.issuedOn && /^\d{4}-\d{2}-\d{2}$/.test(days.issuedOn)) {
        const earliest = new Date(Date.parse(`${days.issuedOn}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
        if (values.paid_on < earliest) errors.paid_on = 'billing.report.error.dateBeforeInvoice';
    }
    if (values.bank_reference.trim().length > 100) errors.bank_reference = 'billing.report.error.referenceLong';
    if (values.payer_name.trim().length > 200) errors.payer_name = 'billing.report.error.payerLong';
    if (values.payer_inn.trim() && !/^\d{14}$/.test(values.payer_inn.trim())) errors.payer_inn = 'billing.report.error.inn';
    const receiptError = receiptProblem(receipt);
    if (receiptError) errors.receipt = receiptError;
    if (!values.bank_reference.trim() && !receipt) errors.evidence = 'billing.report.error.evidence';
    return errors;
}

/** The multipart body of the request (the receipt only when attached). */
export function reportPaymentFormData(values: ReportPaymentValues, receipt: File | null): FormData {
    const form = new FormData();
    form.set('method', values.method);
    form.set('paid_on', values.paid_on);
    if (values.bank_reference.trim()) form.set('bank_reference', values.bank_reference.trim());
    if (values.payer_name.trim()) form.set('payer_name', values.payer_name.trim());
    if (values.payer_inn.trim()) form.set('payer_inn', values.payer_inn.trim());
    if (receipt) form.set('receipt', receipt);
    return form;
}
