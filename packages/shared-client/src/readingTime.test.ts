import { readingTimeMs } from './readingTime';

describe('readingTimeMs', () => {
    test('follows the length of the text and stops at ten seconds', () => {
        expect(readingTimeMs('Ок')).toBe(1630);
        expect(readingTimeMs('  Ок  ')).toBe(1630);
        expect(readingTimeMs('а'.repeat(100))).toBe(8000);
        expect(readingTimeMs('а'.repeat(400))).toBe(10_000);
    });
});
