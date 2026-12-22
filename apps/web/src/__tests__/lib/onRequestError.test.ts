import { captureRequestError } from '@sentry/nextjs';

import { onRequestError } from '@/instrumentation';
import { BizAccessError } from '@/lib/authDiagnostics';

jest.mock('@sentry/nextjs', () => ({ captureRequestError: jest.fn() }));

const report = (error: unknown) => {
    jest.mocked(captureRequestError).mockClear();
    onRequestError(error, {} as never, {} as never);
    return jest.mocked(captureRequestError).mock.calls.length;
};

test('a refusal of the cabinet is not reported, everything else is', () => {
    expect(report(new BizAccessError('NO_BIZ_ACCESS'))).toBe(0);
    expect(report(new BizAccessError('NOT_AUTHENTICATED'))).toBe(0);
    expect(report(new BizAccessError('SERVICE_UNAVAILABLE'))).toBe(1);
    expect(report(new Error('NO_BIZ_ACCESS'))).toBe(1);
    expect(report(undefined)).toBe(1);
});
