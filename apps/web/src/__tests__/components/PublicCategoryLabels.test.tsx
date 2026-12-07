/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { HomeHeader } from '@/app/_components/HomeClientComponents';
jest.mock('next/navigation',()=>({useRouter:()=>({push:jest.fn(),replace:jest.fn()})}));
jest.mock('@/app/_components/i18n/LanguageProvider',()=>({useLanguage:()=>({t:(_key:string,fallback:string)=>fallback})}));

it('shows the public category name but keeps slug URLs and selected filter identities', () => {
    const slug = 'zhenskaya-parikmaherskaya';
    const categoryLabels = {[slug]:'Женская парикмахерская'};
    render(<HomeHeader q="" cat={slug} categories={[slug]} categoryLabels={categoryLabels} totalResults={1} />);
    const chip = screen.getByRole('link',{name:'Женская парикмахерская'});
    expect(chip.getAttribute('href')).toBe(`/?cat=${slug}`);
    // The selected chip is the filled one and says so to screen readers.
    expect(chip.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link',{name:'Все'}).getAttribute('aria-current')).toBeNull();
    expect(screen.queryByText(slug)).toBeNull();
});
