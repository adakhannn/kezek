/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import { promotionEn } from '@/app/_components/i18n/dictionaries/promotion.en';
import { promotionRu } from '@/app/_components/i18n/dictionaries/promotion.ru';
import { ReviewStep } from '@/app/b/[slug]/flow/ReviewStep';
import type { Promotion } from '@/app/b/[slug]/types';

const translate = (dictionary: Record<string, string>) => (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;

const promotions: Promotion[] = [
    { id: 'n', branch_id: 'b', promotion_type: 'free_after_n_visits', title_ru: 'Лояльность', title_en: 'Loyalty', params: { visit_count: 5 } },
    { id: 'f', branch_id: 'b', promotion_type: 'first_visit_discount', title_ru: null, params: { discount_percent: 20 } },
    // R1: a hidden type and invalid params are never shown.
    { id: 'old', branch_id: 'b', promotion_type: 'birthday_discount', title_ru: 'ДР', params: { discount_percent: 10 } },
    { id: 'bad', branch_id: 'b', promotion_type: 'first_visit_discount', title_ru: 'Плохая', params: { discount_percent: 0 } },
];

function renderStep(props: { signedIn?: boolean; locale?: 'ru' | 'en'; list?: Promotion[] }) {
    const locale = props.locale ?? 'ru';
    const t = translate(locale === 'en' ? promotionEn : promotionRu);
    return render(
        <ReviewStep
            when="10 декабря, 14:00" services={[]} totalDuration={0} priceFrom={0} priceTo={0} master={null}
            salonName="Салон" branchName={null} branchAddress={null} canChangeBranch={false} onChange={() => undefined}
            promotions={props.list ?? promotions} signedIn={props.signedIn} guestNote={null} locale={locale} t={t}
        />,
    );
}

test('an info block with each condition and the honest note; hidden and invalid promotions are not listed (R9)', () => {
    renderStep({ signedIn: true });
    const block = screen.getByTestId('booking-promotions');
    expect(within(block).getByText('Акции филиала')).toBeTruthy();
    expect(within(block).getByText('Лояльность — Каждый 5-й визит в этом филиале — бесплатно')).toBeTruthy();
    expect(within(block).getByText('Скидка 20% на первый визит в салон')).toBeTruthy();
    expect(within(block).getAllByRole('listitem')).toHaveLength(2);
    expect(within(block).getByText(promotionRu['promotion.confirm.note'])).toBeTruthy();
    expect(screen.queryByTestId('booking-promotions-guest')).toBeNull();
    expect(screen.queryByText(/применится/)).toBeNull();
});

test('a guest is asked to sign in; English uses the English title and text', () => {
    renderStep({ signedIn: false, locale: 'en' });
    expect(screen.getByText('Branch promotions')).toBeTruthy();
    expect(screen.getByText('Loyalty — Every visit number 5 at this branch is free')).toBeTruthy();
    expect(screen.getByTestId('booking-promotions-guest').textContent).toBe('Sign in to get the promotion discount');
});

test('no block when no promotion can be shown', () => {
    renderStep({ list: [promotions[2]] });
    expect(screen.queryByTestId('booking-promotions')).toBeNull();
});
