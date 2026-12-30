import { hasBusinessDashboardAccess, pathToPreferredCabinet } from '@/lib/cabinetAccess';

test('a super admin gets no dashboard of a business', () => {
    expect(hasBusinessDashboardAccess(false, true)).toBe(true);
    expect(hasBusinessDashboardAccess(false, false)).toBe(false);
    expect(hasBusinessDashboardAccess(true, true)).toBe(false);
});

test('the chosen cabinet is remembered by its path', () => {
    expect(['/admin', '/dashboard', '/administrator', '/staff', '/cabinet'].map(pathToPreferredCabinet)).toEqual(['admin', 'dashboard', 'administrator', 'staff', 'cabinet']);
    expect(pathToPreferredCabinet('/other')).toBeNull();
});
