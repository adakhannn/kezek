import { canAskForReview, compareByReviewRating, formatReviewAvg, publicReviewRating, reviewCountForm } from './reviewRating';

describe('public review rating (docs/RATINGS_V2.md §1)', () => {
    test('fewer than three reviews or no average is «Новый», never a default number', () => {
        expect(publicReviewRating({ review_avg: null, review_count: 0 })).toEqual({ kind: 'new', count: 0 });
        expect(publicReviewRating({ review_avg: 4.5, review_count: 2 })).toEqual({ kind: 'new', count: 2 });
        expect(publicReviewRating({ review_avg: null, review_count: 5 })).toEqual({ kind: 'new', count: 5 });
        expect(publicReviewRating(undefined)).toEqual({ kind: 'new', count: 0 });
        // An older server still sends rating_score only: no number either.
        expect(publicReviewRating({ rating_score: 10 } as never)).toEqual({ kind: 'new', count: 0 });
    });

    test('three or more reviews show the average with one decimal; numeric strings are read', () => {
        expect(publicReviewRating({ review_avg: 4.25, review_count: 3 })).toEqual({ kind: 'rated', value: 4.25, count: 3, label: '4.3' });
        expect(publicReviewRating({ review_avg: '4.80', review_count: 37 })).toEqual({ kind: 'rated', value: 4.8, count: 37, label: '4.8' });
        expect(formatReviewAvg(5.4)).toBe('5.0');
        expect(formatReviewAvg(0.5)).toBe('1.0');
    });

    test('catalog order: rated by value then count, «Новый» after, stable among them', () => {
        const rows = [
            { id: 'new1', review_avg: null, review_count: 1 },
            { id: 'b', review_avg: 4.5, review_count: 10 },
            { id: 'a', review_avg: 4.8, review_count: 3 },
            { id: 'c', review_avg: 4.5, review_count: 30 },
            { id: 'new2', review_avg: null, review_count: 0 },
        ];
        expect([...rows].sort(compareByReviewRating).map((r) => r.id)).toEqual(['a', 'c', 'b', 'new1', 'new2']);
    });

    test('review count forms', () => {
        expect([1, 2, 5, 11, 21, 22, 37, 112].map((n) => reviewCountForm(n, 'ru'))).toEqual(['one', 'few', 'many', 'many', 'one', 'few', 'many', 'many']);
        expect([1, 2, 37].map((n) => reviewCountForm(n, 'en'))).toEqual(['one', 'many', 'many']);
        expect([1, 2, 37].map((n) => reviewCountForm(n, 'ky'))).toEqual(['one', 'one', 'one']);
    });
});

test('the QR for a review: a visit that is done or has begun, not one ahead, cancelled or missed', () => {
    const now = Date.parse('2027-01-02T10:00:00Z');
    const ask = (status: string | null, start_at: string) => canAskForReview({ status, start_at }, now);
    expect(ask('confirmed', '2027-01-02T09:55:00Z')).toBe(true);
    expect(ask('confirmed', '2027-01-02T10:05:00Z')).toBe(false);
    expect(ask('paid', '2027-01-01T10:00:00Z')).toBe(true);
    expect(['hold', 'cancelled', 'no_show', null].map((status) => ask(status, '2027-01-02T09:00:00Z'))).toEqual([false, false, false, false]);
});
