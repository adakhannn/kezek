/** @jest-environment jsdom */
import { render } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { BrandLogo, BrandSign } from '@/app/_components/BrandMark';
import { rootMetadata } from '@/app/rootMetadata';

const REPO = path.resolve(__dirname, '../../../../..');
const master = (name: string) => readFileSync(path.join(REPO, 'docs/brand', name), 'utf8');
const shapes = (markup: string) => [...markup.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
const box = (markup: string, tag: string) => markup.match(new RegExp(`<${tag} [^>]*>`))?.[0].match(/(?:x|y|width|height|rx|cx|cy|r)="[^"]+"/g);

describe('the mark on the pages', () => {
    test('the sign and the logo are the drawings of docs/brand', () => {
        const sign = render(<BrandSign />).container.innerHTML;
        const logo = render(<BrandLogo />).container.innerHTML;
        for (const file of ['sign-on-light.svg', 'sign-on-dark.svg']) {
            expect(shapes(sign)).toEqual(shapes(master(file)));
            expect(box(sign, 'rect')).toEqual(box(master(file), 'rect'));
            expect(box(sign, 'circle')).toEqual(box(master(file), 'circle'));
        }
        expect(shapes(logo)).toEqual(shapes(master('logo-on-light.svg')));
    });

    test('it follows the theme and is silent for a screen reader', () => {
        const { container } = render(<BrandLogo testId="logo" />);
        const svg = container.querySelector('[data-testid="logo"]');
        expect(svg?.getAttribute('aria-hidden')).toBe('true');
        expect(container.innerHTML).toContain('var(--brand-line)');
        expect(container.innerHTML).toContain('currentColor');
    });

    test('every icon of the page and of the installed site exists', () => {
        const icons = (rootMetadata('ru').icons as { url: string }[]).map(({ url }) => url);
        const manifest = JSON.parse(readFileSync(path.join(REPO, 'apps/web/src/app/manifest.webmanifest'), 'utf8')) as { name: string; icons: { src: string; purpose?: string }[] };
        expect(icons).toContain('/favicon-48.png');
        expect(manifest.icons.some(({ purpose }) => purpose === 'maskable')).toBe(true);
        for (const file of [...icons, ...manifest.icons.map(({ src }) => src)]) {
            expect(existsSync(path.join(REPO, 'apps/web/public', file))).toBe(true);
        }
    });
});
