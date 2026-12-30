/** @jest-environment jsdom */

import { act, render, screen } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import BookingPage from '@/app/b/[slug]/booking/page';
import { BusinessNotReady } from '@/app/b/[slug]/BusinessNotReady';
import BusinessPage from '@/app/b/[slug]/page';
import { openPlacePage } from '@/lib/placePage';
import { viewerManagesBusiness } from '@/lib/publicBusinessViewer';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn().mockResolvedValue('ru'), getT: jest.fn(() => (key: string) => key) }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ BusinessPageViewTracker: () => null }));
jest.mock('next/navigation', () => ({ ...jest.requireActual('next/navigation'), useRouter: () => ({}) }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: async () => ({ audience: null, signedIn: false }) }));
jest.mock('@/lib/publicBusinessViewer', () => ({ viewerManagesBusiness: jest.fn() }));
jest.mock('@/lib/publicBusinessPageData', () => ({ loadPublicBusinessPage: jest.fn() }));
jest.mock('@/lib/placePage', () => ({ openPlacePage: jest.fn() }));
jest.mock('@/app/b/[slug]/BusinessInfo', () => ({ __esModule: true, default: () => <div data-testid="business-info" /> }));
jest.mock('@/app/b/[slug]/booking/BookingFormClient', () => ({ BookingFormClient: () => <div data-testid="booking-form" /> }));

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    (useLanguage as jest.Mock).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key as keyof typeof dictionary] ?? fallback ?? key });
    return dictionary;
}

const biz = { id: 'biz-1', slug: 'salon', name: 'Salon One', address: '', phones: [], rating_score: null };
const pageData = (bookable: boolean) => ({ biz, branches: [], services: [], staff: [], promotions: [], bookable });
const opened = (bookable: boolean) => ({ present: { data: pageData(bookable), hours: {}, closures: {} }, last: null });

describe('BusinessNotReady', () => {
    it.each(['ru', 'ky', 'en'] as const)('shows a calm state with no counters, no badge and no empty call button in %s', (locale) => {
        const dictionary = setLanguage(locale);

        const { container } = render(<BusinessNotReady biz={{ name: 'Salon One' }} />);

        expect(screen.getByText(dictionary['business.notReady.title'])).toBeTruthy();
        expect(screen.queryByText(dictionary['business.hero.badge'])).toBeNull();
        expect(screen.queryByText(dictionary['booking.contacts.call'])).toBeNull();
        expect(screen.queryByTestId('business-metrics')).toBeNull();
        expect(container.querySelectorAll('a[href*="/booking"]')).toHaveLength(0);
        expect(screen.queryByTestId('business-not-ready-owner')).toBeNull();
    });

    it('offers the salon contacts only when there are some', () => {
        const dictionary = setLanguage('ru');

        render(<BusinessNotReady biz={{ name: 'Salon One', contact_phone: '+996555123456' }} />);

        expect(screen.getByText(dictionary['business.notReady.contactsHint'])).toBeTruthy();
        expect(screen.getByRole('link', { name: dictionary['booking.contacts.call'] }).getAttribute('href')).toContain('+996555123456');
    });

    it('shows the owner the way to the launch steps', () => {
        const dictionary = setLanguage('ru');

        render(<BusinessNotReady biz={{ name: 'Salon One' }} isManager />);

        expect(screen.getByRole('link', { name: dictionary['business.notReady.ownerAction'] }).getAttribute('href')).toBe('/dashboard');
    });
});

describe('public business pages', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        setLanguage('ru');
    });

    it('/b/{slug} of a business nobody can book renders the calm state, not the landing', async () => {
        (openPlacePage as jest.Mock).mockResolvedValue(opened(false));
        (viewerManagesBusiness as jest.Mock).mockResolvedValue(true);

        render(await BusinessPage({ params: Promise.resolve({ slug: 'salon' }), searchParams: Promise.resolve({ staff: 'abcdefgh' }) }));

        expect(screen.getByTestId('business-not-ready')).toBeTruthy();
        expect(screen.getByTestId('business-not-ready-owner')).toBeTruthy();
        expect(screen.queryByTestId('business-info')).toBeNull();
        // What the link names decides whether the answer of last time will do meanwhile.
        expect(openPlacePage).toHaveBeenCalledWith('salon', expect.objectContaining({ staff: 'abcdefgh', branch: null, services: [] }));
    });

    it('/b/{slug} of a bookable business renders the landing', async () => {
        (openPlacePage as jest.Mock).mockResolvedValue(opened(true));

        render(await BusinessPage({ params: Promise.resolve({ slug: 'salon' }) }));

        expect(screen.getByTestId('business-info')).toBeTruthy();
        expect(viewerManagesBusiness).not.toHaveBeenCalled();
    });

    it('/b/{slug} of nobody is a real «not found»', async () => {
        (openPlacePage as jest.Mock).mockResolvedValue(null);

        await expect(BusinessPage({ params: Promise.resolve({ slug: 'nobody' }) })).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
    });

    it('/b/{slug} that turns out closed for booking behind the page of last time shows its owner the way', async () => {
        const present = Promise.resolve(opened(false).present);
        (openPlacePage as jest.Mock).mockResolvedValue({ present, last: pageData(true) });
        (viewerManagesBusiness as jest.Mock).mockResolvedValue(true);

        const page = await BusinessPage({ params: Promise.resolve({ slug: 'salon' }) });
        await act(async () => { render(page); });

        expect(screen.getByTestId('business-not-ready-owner')).toBeTruthy();
        expect(viewerManagesBusiness).toHaveBeenCalledWith('biz-1');
    });

    it('/b/{slug}/booking of a business nobody can book renders the calm state, not an empty form', async () => {
        (loadPublicBusinessPage as jest.Mock).mockResolvedValue(pageData(false));
        (viewerManagesBusiness as jest.Mock).mockResolvedValue(false);

        render(await BookingPage({ params: Promise.resolve({ slug: 'salon' }) }));

        expect(screen.getByTestId('business-not-ready')).toBeTruthy();
        expect(screen.queryByTestId('booking-form')).toBeNull();
    });

    it('/b/{slug}/booking of a bookable business renders the booking form', async () => {
        (loadPublicBusinessPage as jest.Mock).mockResolvedValue(pageData(true));

        render(await BookingPage({ params: Promise.resolve({ slug: 'salon' }) }));

        expect(screen.getByTestId('booking-form')).toBeTruthy();
    });
});
