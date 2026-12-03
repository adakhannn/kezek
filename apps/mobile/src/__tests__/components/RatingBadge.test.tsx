import React from 'react';
import { render, screen } from '@testing-library/react-native';

import RankingBadgeChip from '../../components/ui/RankingBadgeChip';
import RatingBadge, { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import { fetchStaffRankingBadges, toRankingBadge } from '../../hooks/useStaffRankingBadges';
import { createTranslate } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { rankingBadgeText, rankingPeriodText, reviewCountText } from '../../lib/ratingText';

// The badge is hidden from screen readers by default; the text is still drawn.
const hidden = { includeHiddenElements: true };

describe('RatingBadge: the public review rating (docs/RATINGS_V2.md §1)', () => {
    test('three or more reviews: «4.8 ★ · 37 отзывов»', () => {
        render(<RatingBadge review_avg={4.8} review_count={37} />);
        expect(screen.getByText('4.8', hidden)).toBeTruthy();
        expect(screen.getByText('· 37 отзывов', hidden)).toBeTruthy();
    });

    test('compact shows the number without the count', () => {
        render(<RatingBadge review_avg={4.25} review_count={3} compact />);
        expect(screen.getByText('4.3', hidden)).toBeTruthy();
        expect(screen.queryByText(/отзыв/, hidden)).toBeNull();
    });

    test.each([
        [null, 0],
        [null, 5],
        [4.5, 2],
        [undefined, undefined],
    ])('review_avg %p with %p reviews is «Новый», never a number', (avg, count) => {
        render(<RatingBadge review_avg={avg} review_count={count} />);
        expect(screen.getByText('Новый', hidden)).toBeTruthy();
        expect(screen.queryByText(/\d\.\d/, hidden)).toBeNull();
    });

    test('accessible: reads the rating in words', () => {
        render(<RatingBadge review_avg={4.8} review_count={21} accessible />);
        expect(screen.getByLabelText('Оценка 4.8 из 5, 21 отзыв')).toBeTruthy();
        const t = createTranslate('en');
        expect(reviewRatingA11yLabel(t, { review_avg: null, review_count: 0 })).toBe('New: fewer than three reviews yet');
    });
});

describe('rating texts', () => {
    test('review counts in three languages', () => {
        expect([1, 3, 5, 21].map((count) => reviewCountText(createTranslate('ru'), count))).toEqual(['1 отзыв', '3 отзыва', '5 отзывов', '21 отзыв']);
        expect([1, 3].map((count) => reviewCountText(createTranslate('en'), count))).toEqual(['1 review', '3 reviews']);
        expect(reviewCountText(createTranslate('ky'), 3)).toBe('3 пикир');
    });

    test('periods and the badge, as the website', () => {
        const ru = createTranslate('ru');
        expect(rankingPeriodText(ru, 'month', '2026-11-01')).toBe('ноябрь 2026');
        expect(rankingPeriodText(ru, 'year', '2026-01-01')).toBe('2026 год');
        expect(rankingPeriodText(createTranslate('en'), 'month', '2026-11-01')).toBe('November 2026');
        expect(rankingPeriodText(createTranslate('ky'), 'month', '2026-11-01')).toBe('2026-ж. ноябрь');
        const badge = { place: 2, period_kind: 'month' as const, period_start: '2026-11-01', city: 'osh' as const, specialty: 'barber' as const };
        expect(rankingBadgeText(ru, badge)).toBe('Топ-3 барберов Оша · ноябрь 2026');
        expect(rankingBadgeText(ru, { ...badge, place: 1 })).toBe('№1 среди барберов Оша · ноябрь 2026');
        expect(rankingBadgeText(createTranslate('en'), { ...badge, place: 7 })).toBe('Top 10 barbers in Osh · November 2026');
    });
});

describe('ranking badge', () => {
    afterEach(() => jest.restoreAllMocks());

    test('the chip shows the badge text, nothing without a badge', () => {
        const { rerender } = render(
            <RankingBadgeChip badge={{ place: 3, period_kind: 'year', period_start: '2025-01-01', city: 'bishkek', specialty: 'nails' }} />,
        );
        expect(screen.getByText('Топ-3 мастеров маникюра Бишкека · 2025 год')).toBeTruthy();
        rerender(<RankingBadgeChip badge={null} />);
        expect(screen.queryByTestId('ranking-badge')).toBeNull();
    });

    test('rows of a newer server are dropped', () => {
        expect(toRankingBadge({ place: 1, period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'astronaut' })).toBeNull();
        expect(toRankingBadge({ place: 1, period_kind: 'week', period_start: '2026-11-01', city: 'osh', specialty: 'hair' })).toBeNull();
    });

    test('the RPC is asked once per distinct master; a failed read is no badges', async () => {
        const rpc = jest.spyOn(supabase, 'rpc');
        rpc.mockResolvedValueOnce({
            data: [{ staff_id: 's1', place: 2, period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber' }],
            error: null,
        } as never);
        expect(await fetchStaffRankingBadges(['s2', 's1', 's1', ''])).toEqual({
            s1: { place: 2, period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber' },
        });
        expect(rpc).toHaveBeenCalledWith('staff_ranking_badges', { p_staff_ids: ['s1', 's2'] });

        rpc.mockResolvedValueOnce({ data: null, error: { code: '42883', message: 'missing' } } as never);
        expect(await fetchStaffRankingBadges(['s1'])).toEqual({});
        rpc.mockRejectedValueOnce(new Error('offline'));
        expect(await fetchStaffRankingBadges(['s1'])).toEqual({});
        expect(await fetchStaffRankingBadges([])).toEqual({});
        expect(rpc).toHaveBeenCalledTimes(3);
    });
});
