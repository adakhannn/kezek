import { generateMetadata as bookingMetadata } from '@/app/b/[slug]/booking/page';
import { generateMetadata as pageMetadata } from '@/app/b/[slug]/page';
import { generateMetadata as promotionsMetadata } from '@/app/b/[slug]/promotions/page';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';

jest.mock('@/app/_components/i18n/server', () => ({ getT: () => (key: string) => key, getServerLocale: async () => 'ru' }));
jest.mock('@/lib/publicBusinessPageData', () => ({ loadPublicBusinessPage: jest.fn() }));
jest.mock('@/app/b/[slug]/BusinessInfo', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/b/[slug]/BusinessNotReady', () => ({ BusinessNotReady: () => null }));
jest.mock('@/app/b/[slug]/booking/BookingFormClient', () => ({ BookingFormClient: () => null }));
jest.mock('@/app/b/[slug]/promotions/PromotionsPageClient', () => ({ __esModule: true, default: () => null }));

const load = jest.mocked(loadPublicBusinessPage);
const props = { params: Promise.resolve({ slug: 'primer' }) };
const pages = [['the page', pageMetadata], ['the booking', bookingMetadata], ['the offers', promotionsMetadata]] as const;

describe.each(pages)('%s of a place and the search engines (businesses.in_catalog)', (_name, metadata) => {
    test('a place that opens only by its link is not indexed', async () => {
        load.mockResolvedValue({ biz: { id: 'b', slug: 'primer', name: 'Салон', in_catalog: false } } as never);
        expect((await metadata(props)).robots).toEqual({ index: false, follow: false });
    });

    test.each([[{ in_catalog: true }], [{}]])('a place of the catalogue is %p', async (flag) => {
        load.mockResolvedValue({ biz: { id: 'b', slug: 'primer', name: 'Салон', ...flag } } as never);
        expect((await metadata(props)).robots).toBeUndefined();
    });

    test('no such place', async () => {
        load.mockResolvedValue(null);
        expect((await metadata(props)).robots).toBeUndefined();
    });
});

test('the offers tell a failed read themselves, the metadata does not fail', async () => {
    load.mockRejectedValue(new Error('down'));
    await expect(promotionsMetadata(props)).resolves.toEqual({ robots: undefined });
});
