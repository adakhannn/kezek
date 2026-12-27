/**
 * Contrast of the direction C «Ритм» colour pairs (docs/design/CLIENT_DESIGN_DIRECTION.md §2.2), read
 * from the real globals.css in light and in dark, WCAG 2.1 formula.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { AUDIENCE_TINTS } from '@shared-client/audienceTint';

import { MONOGRAM_TONE_VALUES } from '@/components/ui/SalonLogo';

const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8').replace(/\r\n/g, '\n');
const homeCss = readFileSync(join(__dirname, '../../app/_components/home/home.module.css'), 'utf8');

function block(start: string): string {
    const at = css.indexOf(start);
    if (at < 0) throw new Error(`missing ${start}`);
    const open = css.indexOf('{', at + start.length - 1);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
        if (css[i] === '{') depth += 1;
        if (css[i] === '}') {
            depth -= 1;
            if (depth === 0) return css.slice(open + 1, i);
        }
    }
    throw new Error(`unclosed ${start}`);
}

function vars(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const match of text.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[match[1]] = match[2].trim();
    return out;
}

const lightVars = vars(block(':root {'));
const darkVars = { ...lightVars, ...vars(block('@media (prefers-color-scheme: dark) {')) };

function resolve(scheme: Record<string, string>, name: string): string {
    let value = scheme[name];
    for (let guard = 0; value && value.startsWith('var(') && guard < 5; guard += 1) {
        value = scheme[value.slice(4, -1).trim()];
    }
    if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a hex colour: ${value}`);
    return value;
}

function luminance(hex: string): number {
    const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
    const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

type Pair = { name: string; fg: string; bg: string; min: number; lightOnly?: boolean; darkOnly?: boolean };

// §2.2. Text pairs need 4.5, non-text (strip cells, the now tick) 3.0.
const PAIRS: Pair[] = [
    { name: 'ink on surface', fg: '--text-primary', bg: '--surface-card', min: 4.5 },
    { name: 'ink on canvas', fg: '--text-primary', bg: '--surface-canvas', min: 4.5 },
    { name: 'ink2 on surface', fg: '--text-secondary', bg: '--surface-card', min: 4.5 },
    { name: 'ink2 on canvas', fg: '--text-secondary', bg: '--surface-canvas', min: 4.5 },
    { name: 'ink3 on surface', fg: '--text-muted', bg: '--surface-card', min: 4.5 },
    { name: 'ink3 on canvas', fg: '--text-muted', bg: '--surface-canvas', min: 4.5 },
    { name: 'ink3 on raised (dark)', fg: '--text-muted', bg: '--surface-raised', min: 4.5, darkOnly: true },
    { name: 'ink2 on raised', fg: '--text-secondary', bg: '--surface-raised', min: 4.5 },
    { name: 'on-ink on ink button', fg: '--on-ink', bg: '--ink-fill', min: 4.5 },
    { name: 'on-ink on pressed ink', fg: '--on-ink', bg: '--ink-fill-pressed', min: 4.5 },
    { name: 'on-selected on ink (selected slot)', fg: '--on-selected', bg: '--selected-ink', min: 4.5 },
    { name: 'free on free-soft (slot text)', fg: '--free', bg: '--free-soft', min: 4.5 },
    { name: 'free cell vs surface', fg: '--free', bg: '--surface-card', min: 3 },
    { name: 'free cell vs busy cell', fg: '--free', bg: '--busy', min: 3 },
    { name: 'now tick vs surface', fg: '--now', bg: '--surface-card', min: 3 },
    { name: 'now text on surface', fg: '--now-text', bg: '--surface-card', min: 4.5 },
    { name: 'promo on surface', fg: '--promo-fg', bg: '--surface-card', min: 4.5 },
    { name: 'promo on promo-soft', fg: '--promo-fg', bg: '--promo-bg', min: 4.5 },
    { name: 'focus ring vs canvas', fg: '--focus-ring', bg: '--surface-canvas', min: 3 },
    { name: 'text action on surface', fg: '--accent-text', bg: '--surface-card', min: 4.5 },
];

// §5.1: the front of the home page and its amber signs.
PAIRS.push(
    { name: 'text on the front', fg: '--facade-text', bg: '--facade', min: 4.5 },
    { name: 'second text on the front', fg: '--facade-text-2', bg: '--facade', min: 4.5 },
    { name: 'text of the search field', fg: '--field-text', bg: '--field', min: 4.5 },
    { name: 'placeholder of the search field', fg: '--field-text-2', bg: '--field', min: 4.5 },
    { name: 'text on the amber sign', fg: '--sign-text', bg: '--sign', min: 4.5 },
    { name: 'white on the chosen day', fg: '--facade-text', bg: '--sign-deep', min: 4.5 },
    { name: 'the chosen day vs the sign', fg: '--sign-deep', bg: '--sign', min: 3 },
);

// W-001: the audience switch.
for (const side of ['women', 'men']) {
    const tint = `--audience-${side}`;
    PAIRS.push(
        { name: `ink on the ${side} tint`, fg: '--text-primary', bg: tint, min: 4.5 },
        { name: `ink2 on the ${side} tint`, fg: '--text-secondary', bg: tint, min: 4.5 },
        { name: `the chosen segment on the ${side} tint`, fg: '--accent-fill', bg: tint, min: 3 },
        ...[tint, '--surface-card', '--surface-canvas'].map((bg) => ({ name: `the ${side} boundary vs ${bg}`, fg: `${tint}-edge`, bg, min: 3 })),
    );
}

describe('direction C colour pairs (§2.2)', () => {
    for (const [scheme, values] of [['light', lightVars], ['dark', darkVars]] as const) {
        describe(scheme, () => {
            for (const pair of PAIRS) {
                if (pair.lightOnly && scheme !== 'light') continue;
                if (pair.darkOnly && scheme !== 'dark') continue;
                test(`${pair.name} ≥ ${pair.min}`, () => {
                    const ratio = contrast(resolve(values, pair.fg), resolve(values, pair.bg));
                    expect(ratio).toBeGreaterThanOrEqual(pair.min);
                });
            }
        });
    }

    test('white stays readable on the buttons of the front, which are a thin white over it', () => {
        const shades = [...homeCss.matchAll(/background: rgba\(255, 255, 255, ([\d.]+)\)/g)].map((match) => Number(match[1]));
        expect(shades.length).toBeGreaterThan(0);
        for (const values of [lightVars, darkVars]) {
            const front = resolve(values, '--facade');
            for (const shade of shades) {
                const mixed = [1, 3, 5].map((at) => Math.round(parseInt(front.slice(at, at + 2), 16) * (1 - shade) + 255 * shade));
                const button = `#${mixed.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
                expect(contrast(resolve(values, '--facade-text'), button)).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    test('the spec values are the ones in globals.css', () => {
        expect(resolve(lightVars, '--ink-fill')).toBe('#0e1014');
        expect(resolve(darkVars, '--ink-fill')).toBe('#f1f3f6');
        expect(resolve(lightVars, '--surface-canvas')).toBe('#f4f5f7');
        expect(resolve(darkVars, '--surface-card')).toBe('#15171c');
        expect(resolve(lightVars, '--free')).toBe('#6d35d0');
        expect(resolve(darkVars, '--free')).toBe('#a888f2');
        expect(resolve(lightVars, '--promo-fg')).toBe('#b8135f');
    });

    test('the audience tints are the shared ones, the same as in the app', () => {
        for (const [scheme, values] of [['light', lightVars], ['dark', darkVars]] as const) {
            for (const side of ['women', 'men'] as const) {
                expect(resolve(values, `--audience-${side}`)).toBe(AUDIENCE_TINTS[scheme][side].tint);
                expect(resolve(values, `--audience-${side}-edge`)).toBe(AUDIENCE_TINTS[scheme][side].edge);
            }
        }
    });

    test('ink3 on raised is avoided in light: the spec measures 4.55, keep it at or above 4.5', () => {
        expect(contrast(resolve(lightVars, '--text-muted'), resolve(lightVars, '--surface-raised'))).toBeGreaterThanOrEqual(4.5);
    });
});

describe('monogram fills (§2.1)', () => {
    test.each(MONOGRAM_TONE_VALUES.map((tone, index) => [index, tone] as const))('tone %i keeps the letter at ≥ 4.5', (_index, tone) => {
        expect(contrast(tone.light[1], tone.light[0])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tone.dark[1], tone.dark[0])).toBeGreaterThanOrEqual(4.5);
    });
});

describe('legacy indigo classes map to graphite (DC1)', () => {
    const theme = block('@theme {');
    test('no indigo hue is left in the Tailwind indigo ramp', () => {
        const ramp = vars(theme);
        for (const step of ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']) {
            const hex = ramp[`--color-indigo-${step}`];
            expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
            const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
            // graphite: channels within 20 of each other (indigo #4f46e5 differs by 159)
            expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(20);
        }
    });

    test('pink (only the end of old indigo gradients) and gray (blue-tinted) are graphite too', () => {
        const ramp = vars(theme);
        const steps = [
            ...['50', '500', '600', '700', '900'].map((step) => `--color-pink-${step}`),
            ...['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'].map((step) => `--color-gray-${step}`),
        ];
        for (const name of steps) {
            const hex = ramp[name];
            expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
            const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
            expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(20);
        }
    });

    test('white text stays readable on the indigo-600/700 buttons', () => {
        const ramp = vars(theme);
        expect(contrast('#ffffff', ramp['--color-indigo-600'])).toBeGreaterThanOrEqual(4.5);
        expect(contrast('#ffffff', ramp['--color-indigo-700'])).toBeGreaterThanOrEqual(4.5);
    });

    test('no indigo values remain in the colour tokens', () => {
        expect(css).not.toMatch(/#4f46e5|#4338ca|#6366f1|#a5b4fc|#818cf8|#7c78ff/i);
    });
});
