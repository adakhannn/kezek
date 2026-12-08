import fs from 'node:fs';
import path from 'node:path';

const mobileRoot = path.resolve(__dirname, '../..');

function read(relativePath: string) {
    return fs.readFileSync(path.join(mobileRoot, relativePath), 'utf8');
}

describe('perceived performance contracts', () => {
    test('booking first paint only blocks on business and branch data', () => {
        const source = read('src/screens/bookingFlow/useBookingScreenData.ts');
        const criticalQuery = source.slice(
            source.indexOf("queryKey: ['business-init', slug]"),
            source.indexOf('enabled: !!slug && activeBusinessSlug !== slug'),
        );

        expect(criticalQuery).toContain(".from('businesses')");
        expect(criticalQuery).toContain(".from('branches')");
        expect(criticalQuery).not.toContain(".from('services')");
        expect(criticalQuery).not.toContain(".from('staff')");
        expect(criticalQuery).not.toContain(".from('branch_promotions')");
    });

    test('the flow entry loads the salon once (no second query, no second hydrate)', () => {
        const bookingScreen = read('src/screens/BookingScreen.tsx');

        expect(bookingScreen).toContain('useBookingScreenData({ slug: noServices ? undefined : slug })');
        expect(bookingScreen).not.toContain('useBookingStep1Business');
        expect(bookingScreen).not.toContain('useBusinessWithBranches');
    });

    test('promotion loading remains outside the first meaningful paint path', () => {
        const source = read('src/screens/bookingFlow/useBookingScreenData.ts');

        expect(source).toContain("queryKey: ['booking-promotions'");
        expect(source).toContain('InteractionManager.runAfterInteractions');
        expect(source).toContain('enabled: canLoad && !!bizId && branchKey.length > 0');
        expect(source).toContain('isLoading: businessQuery.isLoading');
    });

    test('booking context hydration uses a single state commit', () => {
        const context = read('src/contexts/BookingContext.tsx');
        const source = read('src/screens/bookingFlow/useBookingScreenData.ts');

        expect(context).toContain('const hydrateInitialData = useCallback');
        expect(source).toContain('hydrateInitialData(businessQuery.data)');
        expect(source).not.toContain('setBusiness(businessQuery.data.business)');
        expect(source).not.toContain('setBranches(businessQuery.data.branches)');
    });

    test('booking loading state paints recognizable business context immediately', () => {
        const home = read('src/screens/HomeScreen.tsx');
        const booking = read('src/screens/BookingScreen.tsx');

        // Home rows open the salon page with the name to paint at once (direction C: no card button).
        expect(home).toContain('previewName: row.business.name');
        expect(booking).toContain('contextName={businessData?.business.name ?? previewName ?? null}');
        // The entry draws the «Время» frame (progress 2/3) around the skeleton.
        expect(booking).toContain('<BookingStepScreen step="time"');
    });
});
