import { BUSINESS_CONFLICT_SQLSTATE, isConflictSqlState } from '@/lib/sqlConflict';
import { queueFailureResponse } from '@/lib/walkInQueue/walkInQueueService';

// 20261226090600: business refusals raise PT409, because PostgREST re-runs a 40001 transaction without end.
test('PT409 and a real serialization failure (40001) are conflicts; nothing else is', () => {
    expect(BUSINESS_CONFLICT_SQLSTATE).toBe('PT409');
    expect(BUSINESS_CONFLICT_SQLSTATE).toMatch(/^[0-9A-Z]{5}$/);
    for (const code of ['PT409', '40001']) expect(isConflictSqlState(code)).toBe(true);
    for (const code of ['40P01', '55P03', 'P0001', 'pt409', '', null, undefined]) expect(isConflictSqlState(code)).toBe(false);
});

test('the walk-in queue answers a PT409 refusal like a serialization failure', () => {
    for (const code of ['40001', 'PT409']) expect(queueFailureResponse({ message: 'SOMETHING_CHANGED', code }, 'Test').status).toBe(503);
});
