import { ApiError } from '@shared-client/api';

import { createTranslate } from '../../i18n/translate';
import { shiftLocationMessage } from '../../lib/shiftPosition';

const refusal = (error: string, details?: Record<string, unknown>) => new ApiError('x', 403, { ok: false, error, message: 'x', details });

describe('the near-branch refusals of opening a shift (20261208090000)', () => {
    test('too far names the distance and the allowed radius in the app language', () => {
        expect(shiftLocationMessage(refusal('shift_too_far', { distance_m: 1530, radius_m: 300 }), createTranslate('ru')))
            .toBe('Смену можно открыть только рядом с филиалом. До него 1,5 км, а допускается 300 м.');
        expect(shiftLocationMessage(refusal('shift_too_far', { distance_m: 420, radius_m: 300 }), createTranslate('en')))
            .toBe('The shift can be opened only near the branch. It is 420 m away; 300 m is allowed.');
        expect(shiftLocationMessage(refusal('shift_too_far'), createTranslate('ru'))).toBe('Смену можно открыть только рядом с филиалом.');
    });

    test('a missing or imprecise position asks for location access or GPS; other errors are not ours', () => {
        expect(shiftLocationMessage(refusal('location_required'), createTranslate('ru'))).toMatch(/геопозиции/);
        expect(shiftLocationMessage(refusal('location_imprecise'), createTranslate('ru'))).toMatch(/GPS/);
        expect(shiftLocationMessage(refusal('validation'), createTranslate('ru'))).toBeNull();
        expect(shiftLocationMessage(new Error('boom'), createTranslate('ru'))).toBeNull();
    });
});
