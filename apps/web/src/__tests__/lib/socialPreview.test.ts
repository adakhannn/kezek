jest.mock('@/lib/supabaseProxyClient', () => ({ displayAvatarUrl: (url?: string | null) => url ?? null }));

import { existsSync } from 'node:fs';
import path from 'node:path';

import { rootMetadata } from '@/app/rootMetadata';
import { DEFAULT_PREVIEW_IMAGE, salonPreviewImage, socialPreview } from '@/lib/socialPreview';

// docs/BUGS.md B-043: a link in WhatsApp or Telegram was a bare address.
test('every page has a card with the shared picture; its title and text come from the page itself', () => {
    const metadata = rootMetadata('ru');
    expect(metadata.openGraph).toEqual({ type: 'website', siteName: 'Kelchi', images: [DEFAULT_PREVIEW_IMAGE] });
    expect(metadata.metadataBase).toBeInstanceOf(URL);
    expect(existsSync(path.join(process.cwd(), 'public', DEFAULT_PREVIEW_IMAGE.url))).toBe(true);
});

test('a salon shows its cover, else its logo, else the shared picture', () => {
    expect(salonPreviewImage({ cover_url: 'c.jpg', logo_url: 'l.jpg' })).toBe('c.jpg');
    expect(salonPreviewImage({ cover_url: '', logo_url: 'l.jpg' })).toBe('l.jpg');
    expect(salonPreviewImage({})).toBeNull();
    expect(socialPreview({ title: 'Салон', image: 'c.jpg' })).toMatchObject({ title: 'Салон', siteName: 'Kelchi', images: [{ url: 'c.jpg' }] });
    expect(socialPreview({ title: 'Салон', image: null })).toMatchObject({ images: [DEFAULT_PREVIEW_IMAGE] });
});
