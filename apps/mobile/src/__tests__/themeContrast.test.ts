import { colors } from '../constants/colors';

type Rgb = [number, number, number];

function parseHex(value: string): Rgb {
    const hex = value.replace('#', '');
    return [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as Rgb;
}

function relativeLuminance(value: string): number {
    const channels = parseHex(value).map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
    });

    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foreground: string, background: string): number {
    const foregroundLuminance = relativeLuminance(foreground);
    const backgroundLuminance = relativeLuminance(background);
    const lighter = Math.max(foregroundLuminance, backgroundLuminance);
    const darker = Math.min(foregroundLuminance, backgroundLuminance);
    return (lighter + 0.05) / (darker + 0.05);
}

function composite(foreground: string, background: string, alpha: number): string {
    const foregroundRgb = parseHex(foreground);
    const backgroundRgb = parseHex(background);
    const channels = foregroundRgb.map((channel, index) =>
        Math.round(channel * alpha + backgroundRgb[index] * (1 - alpha)),
    );

    return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** A fill as it shows on a card: a hex as is, an rgba composited over the card surface. */
function onCard(fill: string): string {
    const rgba = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(fill);
    if (!rgba) return fill;
    const [r, g, b, alpha] = rgba.slice(1).map(Number);
    const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    return composite(hex, colors.surface.card, alpha);
}

describe('W-001: the tint of the chosen side', () => {
    test.each(['women', 'men'] as const)('%s: text >= 4.5:1, the boundary >= 3:1', (side) => {
        const { tint, edge } = colors.audience[side];
        expect(contrastRatio(colors.text.primary, tint)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(colors.text.secondary, tint)).toBeGreaterThanOrEqual(4.5);
        for (const surface of [tint, colors.surface.canvas, colors.surface.card]) {
            expect(contrastRatio(edge, surface)).toBeGreaterThanOrEqual(3);
        }
    });
});

/** The violet front and the signs on ropes (docs/design/CLIENT_DESIGN_DIRECTION.md §2.1, §5.1). */
describe('the home screen', () => {
    const { home } = colors;
    const onVeil = composite(home.onFront, home.front, 0.14);

    test('the veil is the one these pairs are counted with', () => {
        expect(home.veil).toBe('rgba(255, 255, 255, 0.14)');
    });

    test.each([
        ['the title on the front', home.onFront, home.front],
        ['the lead on the front', home.onFront2, home.front],
        ['a button of the filters', home.onFront, onVeil],
        ['the chosen button', home.signDeep, home.onFront],
        ['the placeholder of the search', colors.text.secondary, home.field],
        ['the typed words', colors.text.primary, home.field],
        ['words on an amber sign', home.onSign, home.sign],
        ['the chosen day on the amber sign', home.onFront, home.signDeep],
        ['the main button of an amber sign', home.onFront, home.signButton],
    ])('text: %s is at least 4.5:1', (_name, foreground, background) => {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    });

    test.each([
        ['the amber ring of the search', home.sign, home.front],
        ['an amber sign on the front', home.sign, home.front],
        ['an amber sign on the page', home.sign, colors.surface.page],
    ])('non-text: %s is at least 3:1', (_name, foreground, background) => {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(3);
    });
});

describe('semantic theme contrast', () => {
    test.each([
        ['primary on page', colors.text.primary, colors.surface.canvas],
        ['secondary on page', colors.text.secondary, colors.surface.canvas],
        ['tertiary on card', colors.text.tertiary, colors.surface.card],
        ['danger CTA', colors.text.dangerButton, colors.status.danger],
    ])('%s is at least WCAG AA for normal text', (_name, foreground, background) => {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    });

    test.each([
        ['solid primary', colors.accent.onFill, colors.accent.fill],
        ['pressed primary', colors.accent.onFill, colors.accent.fillPressed],
        ['accent text on card', colors.accent.text, colors.surface.card],
        ['accent text on page', colors.accent.text, colors.surface.page],
        ['disabled primary label', colors.text.tertiary, colors.surface.elevated],
        ['unavailable day number', colors.text.tertiary, colors.surface.card],
    ])('client design: %s is at least WCAG AA', (_name, foreground, background) => {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    });

    test('a selected row keeps its surface and shows an ink ring (non-text >= 3:1)', () => {
        expect(contrastRatio(colors.selected.border, colors.surface.card)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(colors.selected.border, colors.surface.canvas)).toBeGreaterThanOrEqual(3);
        // Legacy option cards (role application) use the quiet translucent tint.
        expect(contrastRatio(colors.text.primary, onCard(colors.fill.selected))).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(colors.text.secondary, onCard(colors.fill.selected))).toBeGreaterThanOrEqual(4.5);
    });

    test.each(colors.monogram.map((pair, index) => [index, pair.fg, pair.bg]))(
        'monogram pair %s is readable',
        (_index, foreground, background) => {
            expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
        },
    );

    test('Telegram CTA remains readable over its translucent surface on a card', () => {
        const telegramSurface = composite('#60a5fa', colors.surface.card, 0.16);
        expect(contrastRatio(colors.auth.telegramButtonText, telegramSurface)).toBeGreaterThanOrEqual(4.5);
    });

    test('disabled controls remain visibly distinct instead of nearly disappearing', () => {
        expect(colors.interactive.disabledOpacity).toBeGreaterThanOrEqual(0.7);
    });

    test.each(Object.entries(colors.tone))('%s tone text is readable on cards and on its own fill', (_name, tone) => {
        expect(contrastRatio(tone.fg, colors.surface.card)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tone.fg, onCard(tone.bg))).toBeGreaterThanOrEqual(4.5);
    });
});

/** Direction C «Ритм», the dark column of docs/design/CLIENT_DESIGN_DIRECTION.md §2.1–§2.2. */
describe('direction C tokens (dark, app)', () => {
    test('the palette is the spec: graphite surfaces, ink actions, violet, amber and magenta on time', () => {
        expect(colors.surface).toMatchObject({ canvas: '#0b0c0f', page: '#0b0c0f', card: '#15171c', elevated: '#1d2026', emphasis: '#1d2026' });
        expect(colors.text).toMatchObject({ primary: '#f1f3f6', secondary: '#a6acb8', tertiary: '#878d99', muted: '#878d99' });
        expect(colors.border).toMatchObject({ subtle: '#262a31', light: '#343943' });
        expect(colors.accent).toMatchObject({ fill: '#f1f3f6', fillPressed: '#d4d8df', onFill: '#0b0c0f', text: '#f1f3f6' });
        expect(colors.selected).toMatchObject({ fill: '#f1f3f6', border: '#f1f3f6', onFill: '#0b0c0f' });
        expect(colors.availability).toEqual({ free: '#a888f2', freeSoft: '#221b33', busy: '#2a2e36', now: '#fc9619', nowText: '#ffb457' });
        expect(colors.tone.promo).toMatchObject({ fg: '#ff7db8', bg: '#3a1627' });
        expect(colors.brand.violet).toBe('#a888f2');
    });

    test('no blue-black surface or indigo action is left in the shared tokens', () => {
        const shared = [colors.surface.canvas, colors.surface.page, colors.surface.card, colors.surface.elevated, colors.accent.fill, colors.accent.primary, colors.accent.text, colors.selected.fill, colors.interactive.focusRing];
        for (const value of shared) {
            expect(['#030712', '#0b1220', '#111827', '#1a2235', '#4f46e5', '#4338ca', '#a5b4fc', '#818cf8']).not.toContain(value);
        }
    });

    test.each([
        ['ink on surface', colors.text.primary, colors.surface.card],
        ['ink on canvas', colors.text.primary, colors.surface.canvas],
        ['ink on raised', colors.text.primary, colors.surface.elevated],
        ['ink2 on surface', colors.text.secondary, colors.surface.card],
        ['ink2 on canvas', colors.text.secondary, colors.surface.canvas],
        ['ink2 on raised', colors.text.secondary, colors.surface.elevated],
        ['ink3 on surface', colors.text.tertiary, colors.surface.card],
        ['ink3 on canvas', colors.text.tertiary, colors.surface.canvas],
        ['ink3 on raised', colors.text.tertiary, colors.surface.elevated],
        ['on-ink on ink button', colors.accent.onFill, colors.accent.fill],
        ['on-ink on pressed ink button', colors.accent.onFill, colors.accent.fillPressed],
        ['on-selected on ink (selected slot, chip, day)', colors.selected.onFill, colors.selected.fill],
        ['free on free-soft (slot text)', colors.availability.free, colors.availability.freeSoft],
        ['ink2 on free-soft (slot caption)', colors.text.secondary, colors.availability.freeSoft],
        ['now text on surface («сегодня»)', colors.availability.nowText, colors.surface.card],
        ['promo on surface', colors.tone.promo.fg, colors.surface.card],
        ['promo on promo-soft', colors.tone.promo.fg, colors.tone.promo.bg],
        ['text action on surface', colors.accent.text, colors.surface.card],
        ['outline / secondary button label on raised', colors.text.primary, colors.surface.elevated],
        ['danger text action on surface', colors.tone.danger.fg, colors.surface.card],
    ])('text: %s is at least 4.5:1', (_name, foreground, background) => {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    });

    test.each([
        ['free cell vs surface', colors.availability.free, colors.surface.card],
        ['free cell vs busy cell', colors.availability.free, colors.availability.busy],
        ['now tick vs surface', colors.availability.now, colors.surface.card],
        ['day bar fill vs its track', colors.availability.free, colors.availability.busy],
        ['ink ring of a selected row vs surface', colors.selected.border, colors.surface.card],
        ['switch thumb on its on track', colors.switch.thumbOn, colors.switch.trackOn],
        ['switch thumb on its off track', colors.switch.thumbOff, colors.switch.trackOff],
        // Android: the thumb is wider than the track, its edge lies on the card.
        ['switch thumb (on) on a card', colors.switch.thumbOn, colors.surface.card],
        ['switch thumb (off) on a card', colors.switch.thumbOff, colors.surface.card],
        ['switch track (on) on a card', colors.switch.trackOn, colors.surface.card],
        ['primary (ink) vs a secondary button (raised)', colors.accent.fill, colors.surface.elevated],
        ['primary (ink) vs an outline button (surface)', colors.accent.fill, colors.surface.card],
        ['active tab icon wrap vs the tab bar', colors.accent.fill, colors.surface.card],
    ])('non-text: %s is at least 3:1', (_name, foreground, background) => {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(3);
    });

    test('the busy cell is a quiet track on purpose (meaning is carried by height, not colour)', () => {
        expect(contrastRatio(colors.availability.busy, colors.surface.card)).toBeLessThan(1.5);
    });

    test('on a selected day chip the count bar still reads: on-ink fill over its 30 % track', () => {
        const track = composite('#0b0c0f', colors.selected.fill, 0.3);
        expect(colors.selected.track).toBe('rgba(11, 12, 15, 0.3)');
        expect(contrastRatio(colors.selected.onFill, track)).toBeGreaterThanOrEqual(3);
    });
});
