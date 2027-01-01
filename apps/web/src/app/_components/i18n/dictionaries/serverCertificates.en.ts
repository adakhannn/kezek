// See serverCertificates.ru.ts.
import type { serverCertificatesRu } from './serverCertificates.ru';

export const serverCertificatesEn: Record<keyof typeof serverCertificatesRu, string> = {
    'server.certificates.forbidden': 'Only the business owner sells and changes gift certificates.',
    'server.certificates.notFound': 'No certificate with this code. Check the code: it has 12 letters and digits.',
    'server.certificates.saleInvalid': 'Check the certificate: the amount is 1 to 1,000,000 som in whole numbers, names up to 80 characters.',
    'server.certificates.branchRequired': 'Choose the branch that took the money.',
    'server.certificates.branchInvalid': 'This branch is closed or unavailable. Refresh the page.',
    'server.certificates.keyRequired': 'Could not sell the certificate. Refresh the page and try again.',
    'server.certificates.requestReused': 'This certificate was already sold with other details. Refresh the page.',
    'server.certificates.dateInvalid': 'The term can only be extended: choose a later date, up to five years ahead.',
    'server.certificates.reasonRequired': 'Give the reason for the refund, 3 to 500 characters.',
    'server.certificates.inOpenShift': 'This certificate pays in a shift that is still open. Close it or take the certificate off, then refund.',
    'server.certificates.stale': 'The certificate has changed in the meantime. Refresh the page.',
    'server.certificates.cancelled': 'This certificate was refunded and is no longer valid.',
    'server.certificates.expired': 'The certificate has expired. The owner can extend it.',
    'server.certificates.soldLater': 'The certificate was sold after the day of this shift.',
    'server.certificates.empty': 'Nothing is left on the certificate.',
    'server.certificates.shiftChanged': 'The shift has changed. Refresh it and try again.',
    'server.certificates.shiftClosed': 'The shift is already closed.',
    'server.certificates.busy': 'Someone else is working with the certificate or the shift. Try again in a few seconds.',
    'server.certificates.noShiftAccess': 'No access to this shift.',
    'server.certificates.failed': 'Could not complete the action with the certificate. Try again.',
};
