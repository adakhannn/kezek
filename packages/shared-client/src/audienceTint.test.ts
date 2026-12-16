import { AUDIENCE_TINTS, audienceTintSide } from './audienceTint';

describe('audienceTintSide (W-001)', () => {
    test('each side has its own tint', () => {
        expect(audienceTintSide('women')).toBe('women');
        expect(audienceTintSide('men')).toBe('men');
        for (const scheme of ['light', 'dark'] as const) {
            expect(AUDIENCE_TINTS[scheme].women.tint).not.toBe(AUDIENCE_TINTS[scheme].men.tint);
        }
    });

    test.each([[null], [undefined], ['all'], ['']])('%p stays neutral', (choice) => {
        expect(audienceTintSide(choice)).toBeNull();
    });

    // Pink has red on top and more blue than green; blue has blue on top.
    test.each(['light', 'dark'] as const)('neither pink nor blue (%s)', (scheme) => {
        for (const { tint, edge } of Object.values(AUDIENCE_TINTS[scheme])) {
            for (const hex of [tint, edge]) {
                const [, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
                expect(g).toBeGreaterThan(b);
            }
        }
    });
});
