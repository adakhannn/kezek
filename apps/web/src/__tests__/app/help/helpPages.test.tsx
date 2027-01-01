/** @jest-environment jsdom */
import { HELP_ROLES, helpTexts } from '@shared-client/help';
import { fireEvent, render, screen, within } from '@testing-library/react';

import HelpGuidePage, { generateMetadata as guideMetadata } from '@/app/help/[role]/page';
import HelpPage, { generateMetadata } from '@/app/help/page';

/* «Помощь» (/help): the index with a guide per role and the guides themselves (docs/HELP.md). */

let mockLocale: 'ru' | 'ky' | 'en' = 'ru';
jest.mock('@/app/_components/i18n/server', () => ({
    getServerLocale: async () => mockLocale,
    getT: (locale: string) => {
        const dictionary = jest.requireActual(`@/app/_components/i18n/dictionaries/${locale}`)[locale];
        return (key: string) => dictionary[key] ?? key;
    },
}));
jest.mock('next/navigation', () => ({
    notFound: () => { throw new Error('NOT_FOUND'); },
    useRouter: () => ({ prefetch: () => undefined }),
    usePathname: () => '/help',
}));

const guide = (role: string) => HelpGuidePage({ params: Promise.resolve({ role }) });
beforeEach(() => { mockLocale = 'ru'; });

it.each(['ru', 'ky', 'en'] as const)('the index in %s leads to the guide of every role and to a person', async (locale) => {
    mockLocale = locale;
    render(await HelpPage());
    for (const role of HELP_ROLES) {
        const link = screen.getByTestId(`help-${role}`);
        expect(link.getAttribute('href')).toBe(`/help/${role}`);
        expect(within(link).getByText(helpTexts(locale)[role].title)).toBeTruthy();
    }
    expect(screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('https://wa.me/'))).toHaveLength(1);
    expect((await generateMetadata()).alternates?.canonical).toMatch(/\/help$/);
});

it.each(HELP_ROLES.flatMap((role) => (['ru', 'ky', 'en'] as const).map((locale) => [role, locale] as const)))('the guide of %s in %s has every topic, no bare key and no empty place', async (role, locale) => {
    mockLocale = locale;
    const { container } = render(await guide(role));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(helpTexts(locale)[role].title);
    expect(container.textContent).not.toMatch(/\{\w*\}|help\.\w|\w+\.\w+\.\w+/);
    // The contents lead to the topics of this page.
    const contents = [...screen.getByRole('navigation').querySelectorAll('a')];
    expect(contents.length).toBeGreaterThan(4);
    for (const link of contents) {
        const topic = container.querySelector(link.getAttribute('href')!);
        expect(topic?.querySelector('h3')?.textContent).toBe(link.textContent);
        expect(topic!.querySelectorAll('ol > li').length).toBeGreaterThan(0);
    }
    expect((await guideMetadata({ params: Promise.resolve({ role }) })).title).toContain(helpTexts(locale)[role].title);
});

it('prints the guide', async () => {
    const print = jest.fn();
    window.print = print;
    render(await guide('master'));
    fireEvent.click(screen.getByRole('button', { name: 'Распечатать' }));
    expect(print).toHaveBeenCalledTimes(1);
});

it.each([
    ['owner', 'ru', 'Скачать презентацию', '/slides/ru/kelchi-owner.pdf'],
    ['master', 'ky', 'Презентацияны жүктөп алуу', '/slides/ky/kelchi-master.pdf'],
    ['administrator', 'en', 'Download the slides (in Russian)', '/slides/ru/kelchi-administrator.pdf'],
] as const)('the guide of %s in %s gives its presentation', async (role, locale, name, file) => {
    mockLocale = locale;
    render(await guide(role));
    const link = screen.getByRole('link', { name });
    expect(link.getAttribute('href')).toBe(file);
    expect(link.getAttribute('download')).toBe(`Kelchi. ${helpTexts(locale)[role].title}.pdf`);
});

it('a guide without a presentation offers none', async () => {
    const { container } = render(await guide('client'));
    expect(container.querySelector('a[download]')).toBeNull();
});

it('an unknown role is a page that does not exist', async () => {
    await expect(guide('manager')).rejects.toThrow('NOT_FOUND');
    expect(await guideMetadata({ params: Promise.resolve({ role: 'manager' }) })).toEqual({});
});

it('a topic with a picture shows the screen in the language of the page, one without shows none', async () => {
    mockLocale = 'ky';
    const { container } = render(await guide('owner'));
    const picture = container.querySelector<HTMLImageElement>('#link img')!;
    expect([picture.getAttribute('src'), picture.getAttribute('loading'), picture.width, picture.height]).toEqual(['/help/ky/owner-link.webp', 'lazy', 780, 1120]);
    expect(picture.alt).toContain(container.querySelector('#link h3')!.textContent);
    expect(container.querySelector('#apply img')).toBeNull();
});
