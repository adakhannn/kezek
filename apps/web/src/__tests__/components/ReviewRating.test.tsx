/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { RankingBadgeChip, ReviewRating } from '@/components/ReviewRating';
import { rankingBadgeText, rankingPeriodText } from '@/lib/rankings/rankingText';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const dictionaries = { ru, ky, en };

function setLanguage(locale: keyof typeof dictionaries) {
    const t = (key: string, fallback?: string) => dictionaries[locale][key] ?? fallback ?? key;
    (useLanguage as jest.Mock).mockReturnValue({ locale, t });
    return t;
}

describe('ReviewRating (docs/RATINGS_V2.md §1)', () => {
    test('«4.8 ★ · 37 отзывов» from three reviews on, in each language', () => {
        setLanguage('ru');
        const view = render(<ReviewRating review_avg={4.84} review_count={37} />);
        expect(screen.getByTestId('review-rating').textContent).toBe('4.8★· 37 отзывов');
        expect(screen.getByLabelText('Оценка 4.8 из 5, 37 отзывов')).toBeTruthy();
        setLanguage('ky');
        view.rerender(<ReviewRating review_avg={4.84} review_count={37} />);
        expect(screen.getByTestId('review-rating').textContent).toBe('4.8★· 37 пикир');
        setLanguage('en');
        view.rerender(<ReviewRating review_avg={4.84} review_count={1 + 2} />);
        expect(screen.getByTestId('review-rating').textContent).toBe('4.8★· 3 reviews');
        view.rerender(<ReviewRating review_avg={4.84} review_count={3} compact />);
        expect(screen.getByTestId('review-rating').textContent).toBe('4.8★');
    });

    test('«Новый» below three reviews or without an average; never a 0-100 index as stars', () => {
        setLanguage('ru');
        const view = render(<ReviewRating review_avg={null} review_count={2} />);
        expect(screen.getByTestId('review-rating-new').textContent).toBe('Новый');
        view.rerender(<ReviewRating review_avg={null} review_count={0} />);
        expect(screen.getByTestId('review-rating-new').textContent).toBe('Новый');
        setLanguage('en');
        view.rerender(<ReviewRating review_avg={4} review_count={1} />);
        expect(screen.getByTestId('review-rating-new').textContent).toBe('New');
    });
});

describe('ranking badge (docs/RATINGS_V2.md §3)', () => {
    const badge = { place: 3, period_kind: 'month' as const, period_start: '2026-11-01', city: 'osh' as const, specialty: 'barber' as const };

    test('the badge text in ru, ky and en', () => {
        expect(rankingBadgeText(badge, 'ru', setLanguage('ru'))).toBe('Топ-3 барберов Оша · ноябрь 2026');
        expect(rankingBadgeText({ ...badge, place: 1 }, 'ru', setLanguage('ru'))).toBe('№1 среди барберов Оша · ноябрь 2026');
        expect(rankingBadgeText({ ...badge, place: 7, period_kind: 'year', period_start: '2026-01-01' }, 'ru', setLanguage('ru')))
            .toBe('Топ-10 барберов Оша · 2026 год');
        expect(rankingBadgeText(badge, 'ky', setLanguage('ky'))).toBe('Оштогу барберлер арасында топ-3 · 2026-ж. ноябрь');
        expect(rankingBadgeText(badge, 'en', setLanguage('en'))).toBe('Top 3 barbers in Osh · November 2026');
        expect(rankingPeriodText('month', '2026-01-01', 'ru', setLanguage('ru'))).toBe('январь 2026');
    });

    test('the chip renders the badge and nothing without one', () => {
        setLanguage('ru');
        const view = render(<RankingBadgeChip badge={badge} />);
        expect(screen.getByTestId('ranking-badge').textContent).toBe('🏆Топ-3 барберов Оша · ноябрь 2026');
        view.rerender(<RankingBadgeChip badge={null} />);
        expect(screen.queryByTestId('ranking-badge')).toBeNull();
    });
});
