import appConfig, { androidConfig, backendExtra, PRODUCTION_BACKEND, resolveAppEnv, sentryPlugins } from '../../app.config';

describe('app.config backend selection (MOB-06)', () => {
    test('only a production build defaults to the production backend', () => {
        expect(backendExtra({ EAS_BUILD_PROFILE: 'production' })).toEqual({ appEnv: 'production', ...PRODUCTION_BACKEND });
        expect(backendExtra({ APP_ENV: 'production' }).supabaseUrl).toBe(PRODUCTION_BACKEND.supabaseUrl);
        for (const env of [{}, { EAS_BUILD_PROFILE: 'development' }, { APP_ENV: 'preview' }, { EAS_BUILD_PROFILE: 'preview' }]) {
            expect(backendExtra(env)).toEqual({
                appEnv: resolveAppEnv(env),
                supabaseUrl: undefined,
                supabaseAnonKey: undefined,
                apiUrl: undefined,
            });
        }
    });

    test('EXPO_PUBLIC_* variables choose the backend in every build', () => {
        const env = {
            APP_ENV: 'preview',
            EXPO_PUBLIC_SUPABASE_URL: 'http://192.168.0.10:54321',
            EXPO_PUBLIC_SUPABASE_ANON_KEY: 'local-anon-key',
            EXPO_PUBLIC_API_URL: 'http://192.168.0.10:3000',
        };
        expect(backendExtra(env)).toEqual({
            appEnv: 'preview',
            supabaseUrl: 'http://192.168.0.10:54321',
            supabaseAnonKey: 'local-anon-key',
            apiUrl: 'http://192.168.0.10:3000',
        });
        expect(backendExtra({ ...env, APP_ENV: 'production' }).supabaseUrl).toBe('http://192.168.0.10:54321');
    });

    test('the build environment comes from EXPO_PUBLIC_APP_ENV, APP_ENV or the EAS profile', () => {
        expect(resolveAppEnv({ EXPO_PUBLIC_APP_ENV: 'Production' })).toBe('production');
        expect(resolveAppEnv({ EAS_BUILD_PROFILE: 'preview' })).toBe('preview');
        expect(resolveAppEnv({ APP_ENV: 'staging' })).toBe('development');
        expect(resolveAppEnv({})).toBe('development');
    });

    test('keeps the static app.json config and adds the backend to extra', () => {
        const result = appConfig({ config: { name: 'Kelchi', slug: 'kezek-mobile', extra: { eas: { projectId: 'x' } } } } as never);
        expect(result.name).toBe('Kelchi');
        expect(result.extra).toMatchObject({ eas: { projectId: 'x' } });
        expect(result.extra).toHaveProperty('appEnv');
    });
});

describe('app.config Android push (FCM)', () => {
    test('the EAS file variable GOOGLE_SERVICES_JSON becomes android.googleServicesFile', () => {
        const android = { package: 'kg.kezek.app' };
        expect(androidConfig(android, {})).toEqual(android);
        expect(androidConfig(android, { GOOGLE_SERVICES_JSON: ' /tmp/eas/google-services.json ' }))
            .toEqual({ package: 'kg.kezek.app', googleServicesFile: '/tmp/eas/google-services.json' });
        expect(androidConfig(undefined, { GOOGLE_SERVICES_JSON: '/tmp/g.json' })).toEqual({ googleServicesFile: '/tmp/g.json' });
    });
});

describe('app.config Sentry uploads (MOB-07)', () => {
    test('the upload plugin needs both an organization and a project', () => {
        expect(sentryPlugins({})).toEqual([]);
        expect(sentryPlugins({ SENTRY_ORG: 'kezek' })).toEqual([]);
        expect(sentryPlugins({ SENTRY_ORG: ' kezek ', SENTRY_PROJECT: ' mobile ' })).toEqual([
            ['@sentry/react-native/expo', { organization: 'kezek', project: 'mobile' }],
        ]);
    });

    test('app.json plugins are kept', () => {
        const result = appConfig({ config: { name: 'Kelchi', slug: 'kezek-mobile', plugins: ['expo-secure-store'] } } as never);
        expect(result.plugins?.[0]).toBe('expo-secure-store');
    });
});

describe('app.json native strings per language (C6)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const appJson = require('../../app.json') as { expo: { locales?: Record<string, string>; ios?: { infoPlist?: Record<string, unknown> } } };

    test('the iOS location permission text and app name exist in ru, ky and en', () => {
        expect(Object.keys(appJson.expo.locales ?? {}).sort()).toEqual(['en', 'ky', 'ru']);
        expect(appJson.expo.ios?.infoPlist?.CFBundleAllowMixedLocalizations).toBe(true);
        for (const file of Object.values(appJson.expo.locales ?? {})) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const json = require(`../../${file.replace('./', '')}`) as { ios?: Record<string, string> } & Record<string, unknown>;
            // iOS keys only: top-level keys also become Android strings, and lint failed the release
            // build on translations without a default (EAS build 2b37feb2).
            expect(Object.keys(json)).toEqual(['ios']);
            const strings = json.ios ?? {};
            expect(strings.CFBundleDisplayName).toBe('Kelchi');
            expect(strings.NSLocationWhenInUseUsageDescription).toMatch(/\S/);
            // The master's photo upload opens the gallery (expo-image-picker).
            expect(strings.NSPhotoLibraryUsageDescription).toMatch(/\S/);
            expect(strings.NSMicrophoneUsageDescription).toMatch(/\S/);
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        expect((require('../../locales/ky.json') as { ios: Record<string, string> }).ios.NSLocationWhenInUseUsageDescription).toContain('геолокацияны');
    });

    test('native pickers are configured: date/time picker and the gallery without the camera, the microphone for the booking chats', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const plugins = (require('../../app.json') as { expo: { plugins: (string | [string, Record<string, unknown>])[] } }).expo.plugins;
        const picker = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === '@react-native-community/datetimepicker') as [string, Record<string, unknown>];
        expect(picker[1]).toMatchObject({ android: { datePicker: { colorAccent: { light: '#4f46e5' } }, timePicker: { numbersSelectorColor: { light: '#4f46e5' } } } });
        const imagePicker = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-image-picker') as [string, Record<string, unknown>];
        expect(imagePicker[1]).toMatchObject({ cameraPermission: false });
        expect(imagePicker[1].photosPermission).toMatch(/\S/);
        // The picker's `false` would take the permission away from expo-audio: both say the same.
        const audio = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-audio') as [string, Record<string, unknown>];
        expect(audio[1].microphonePermission).toMatch(/\S/);
        expect(imagePicker[1].microphonePermission).toBe(audio[1].microphonePermission);
    });
});

describe('app.json Android notification icon', () => {
    test('expo-notifications has a white-on-transparent small icon and the accent colour', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const plugins = (require('../../app.json') as { expo: { plugins: (string | [string, Record<string, unknown>])[] } }).expo.plugins;
        const notifications = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications') as [string, Record<string, unknown>];
        expect(notifications[1]).toMatchObject({ icon: './assets/notification-icon.png', color: '#4f46e5', defaultChannel: 'default' });

        // A 96x96 RGBA PNG: Android paints the small icon from its alpha, so it must have transparency.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fs = require('fs') as typeof import('fs');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const path = require('path') as typeof import('path');
        const png = fs.readFileSync(path.join(__dirname, '../../assets/notification-icon.png'));
        expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
        expect(png.readUInt32BE(16)).toBe(96);
        expect(png.readUInt32BE(20)).toBe(96);
        expect(png[25]).toBe(6); // colour type 6: truecolour with alpha
    });
});
