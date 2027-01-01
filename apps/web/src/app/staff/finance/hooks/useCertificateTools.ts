import { useMemo } from 'react';

import type { CertificateAnswer, OpenedCertificate } from '../components/LineCertificate';
import { CertificateRefusal } from '../services/financeDraftSession';
import { validateShiftItem } from '../utils/validation';

import type { useFinanceDraft } from './useFinanceDraft';

/** What a line of the shift needs to pay with a gift certificate: the one opened by its QR, and the command that takes it off. */
export function useCertificateTools({ opened, session, clearPendingSave, t }: {
    opened: OpenedCertificate | null;
    session: ReturnType<typeof useFinanceDraft>['session'];
    clearPendingSave: () => void;
    t: (key: string, fallback?: string) => string;
}) {
    return useMemo(() => ({
        opened,
        set: async (idx: number, code: string | null): Promise<CertificateAnswer> => {
            const line = session.getSnapshot().items[idx];
            if (!line) return { ok: false, message: null };
            const wrong = Object.values(validateShiftItem(line).errors).find(Boolean);
            if (wrong) return { ok: false, message: t(wrong) };
            clearPendingSave();
            try {
                const result = await session.certificate(line, code);
                return { ok: true, amount: result.certificateAmount, left: result.left };
            } catch (error) {
                // Anything but a refusal of the certificate is shown above the draft with its own ways out.
                return { ok: false, message: error instanceof CertificateRefusal && error.message ? error.message : null };
            }
        },
    }), [opened, session, clearPendingSave, t]);
}
