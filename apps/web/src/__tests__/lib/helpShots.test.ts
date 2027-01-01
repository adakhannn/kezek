/** @jest-environment node */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { HELP_ROLES, HELP_SLIDES_ROLES, helpSlides, helpTexts } from '@shared-client/help';

import { HELP_SHOT, HELP_SHOTS, helpShot } from '@/app/help/shots';

/* The pictures of the guides (docs/HELP.md): every listed one exists in three languages, and no file is left over. */

const PUBLIC = join(process.cwd(), 'public');
const LOCALES = ['ru', 'ky', 'en'] as const;
const listed = HELP_ROLES.flatMap((role) => (HELP_SHOTS[role] ?? []).map((topic) => [role, topic] as const));

it.each(listed)('%s, «%s»: a topic of this guide, with a scene that takes its picture', (role, topic) => {
    expect(helpTexts('ru')[role].topics.map(({ id }) => id)).toContain(topic);
    expect(readFileSync(join(process.cwd(), 'e2e/help-shots.spec.ts'), 'utf8')).toContain(`'${role}-${topic}': `);
});

it.each(LOCALES)('the files in %s are the listed ones, each of the size the page is told', (locale) => {
    const wanted = listed.map(([role, topic]) => helpShot(role, topic, locale)!);
    expect(readdirSync(join(PUBLIC, 'help', locale)).map((name) => `/help/${locale}/${name}`).sort()).toEqual([...wanted].sort());
    for (const file of wanted) {
        const picture = readFileSync(join(PUBLIC, file));
        // The extended header of WebP keeps the size less one, in three bytes each.
        expect(picture.toString('latin1', 8, 16)).toBe('WEBPVP8X');
        expect([picture.readUIntLE(24, 3) + 1, picture.readUIntLE(27, 3) + 1]).toEqual([HELP_SHOT.width, HELP_SHOT.height]);
    }
});

it.each(['ru', 'ky'] as const)('the presentations in %s: a PDF per role, light enough for a phone, and no file left over', (locale) => {
    const wanted = HELP_SLIDES_ROLES.map((role) => helpSlides(role, locale)!);
    expect(readdirSync(join(PUBLIC, 'slides', locale)).map((name) => `/slides/${locale}/${name}`).sort()).toEqual([...wanted].sort());
    for (const file of wanted) {
        const slides = readFileSync(join(PUBLIC, file));
        expect(slides.toString('latin1', 0, 5)).toBe('%PDF-');
        expect(slides.length).toBeLessThan(3_000_000);
    }
});

it('a topic without a picture has no address of one', () => {
    expect(helpShot('owner', 'apply', 'ru')).toBeNull();
    expect(helpShot('client', 'link', 'ru')).toBeNull();
});
