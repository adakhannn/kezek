import fs from 'node:fs';
import path from 'node:path';

const MOBILE_ROOT = path.resolve(__dirname, '../..');

describe('mobile visual system chrome', () => {
    test('native appearance and splash match the dark application shell', () => {
        const appConfig = JSON.parse(
            fs.readFileSync(path.join(MOBILE_ROOT, 'app.json'), 'utf8'),
        ).expo;

        expect(appConfig.userInterfaceStyle).toBe('dark');
        expect(appConfig.splash.backgroundColor).toBe('#030712');
    });

    test('the Android icon is the sign on the brand violet, with a one-colour picture for themed icons', () => {
        const { adaptiveIcon } = JSON.parse(fs.readFileSync(path.join(MOBILE_ROOT, 'app.json'), 'utf8')).expo.android;

        expect(adaptiveIcon.backgroundColor).toBe('#6d35d0');
        for (const file of [adaptiveIcon.foregroundImage, adaptiveIcon.monochromeImage]) {
            const png = fs.readFileSync(path.join(MOBILE_ROOT, file));
            expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1024, 1024]);
            expect(png[25]).toBe(6); // with alpha: Android puts its own shape and colour behind the picture
        }
    });

    test('runtime status bar uses light content over the dark shell', () => {
        const appSource = fs.readFileSync(path.join(MOBILE_ROOT, 'App.tsx'), 'utf8');

        expect(appSource).toContain('<StatusBar style="light"');
        expect(appSource).toContain('backgroundColor={colors.surface.page}');
        expect(appSource).not.toContain('<StatusBar style="auto"');
    });
});
