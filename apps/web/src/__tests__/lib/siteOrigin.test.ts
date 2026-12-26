import { getSiteOrigin } from '@/lib/env';
import { getBaseUrl } from '@/lib/seo';
import { DEFAULT_SITE_ORIGIN, getPublicSiteHost, getPublicSiteOrigin } from '@/lib/siteOrigin';

describe('public site origin', () => {
    const originalEnv = process.env;

    afterEach(() => {
        process.env = originalEnv;
    });

    it('defaults to a domain the project controls, never the lost kezek.kg', () => {
        process.env = { ...originalEnv };
        delete process.env.NEXT_PUBLIC_SITE_ORIGIN;

        expect(getPublicSiteOrigin()).toBe(DEFAULT_SITE_ORIGIN);
        expect(getPublicSiteHost()).toBe('kelchi.kg');
        expect(getBaseUrl()).toBe(DEFAULT_SITE_ORIGIN);
        expect(DEFAULT_SITE_ORIGIN).not.toContain('kezek.kg');
    });

    it('normalises the configured origin', () => {
        process.env = { ...originalEnv, NEXT_PUBLIC_SITE_ORIGIN: ' https://example.test/some/path/ ' };

        expect(getPublicSiteOrigin()).toBe('https://example.test');
        expect(getPublicSiteHost()).toBe('example.test');
        expect(getBaseUrl()).toBe('https://example.test');
    });

    it('falls back to the default when the configured value is malformed', () => {
        process.env = { ...originalEnv, NEXT_PUBLIC_SITE_ORIGIN: 'not a url' };

        expect(getPublicSiteOrigin()).toBe(DEFAULT_SITE_ORIGIN);
    });

    // The setting in Vercel can outlive the move: links built from it would lead to the address people are sent away
    // from, and a sign-in that comes back there leaves its cookies on the wrong host.
    it.each(['https://kezek.vercel.app', 'https://kezek.vercel.app/', ' https://KEZEK.vercel.app/some/path '])(
        'does not go back to the address before the move (%j)', (configured) => {
            process.env = { ...originalEnv, NEXT_PUBLIC_SITE_ORIGIN: configured };

            expect(getPublicSiteOrigin()).toBe(DEFAULT_SITE_ORIGIN);
            expect(getSiteOrigin()).toBe(DEFAULT_SITE_ORIGIN);
            expect(getPublicSiteHost()).toBe('kelchi.kg');
        });

    it('keeps the address of a preview and of a local site', () => {
        for (const origin of ['https://kezek-git-branch.vercel.app', 'http://localhost:3000']) {
            process.env = { ...originalEnv, NEXT_PUBLIC_SITE_ORIGIN: origin };

            expect(getPublicSiteOrigin()).toBe(origin);
            expect(getSiteOrigin()).toBe(origin);
        }
    });
});
