import { embeddingApp } from '@/lib/inAppBrowser';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A155F Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.107 Mobile Safari/537.36';

it.each([
    ['Instagram', `${IPHONE} Mobile/22B83 Instagram 356.0.0.35.103 (iPhone14,7; iOS 18_1; ru_RU; ru; scale=3.00; 1170x2532; 661031214)`],
    ['Instagram', `${ANDROID} Instagram 356.0.0.41.101 Android (34/14; 450dpi; 1080x2340; samsung; SM-A155F; a15; mt6789; ru_RU; 661031214)`],
    ['Threads', `${IPHONE} Mobile/22B83 Barcelona 356.0.0.35.103 (iPhone14,7; iOS 18_1; ru_RU; ru)`],
    ['Facebook', `${IPHONE} Mobile/22B83 [FBAN/FBIOS;FBAV/490.0.0.55.109;FBBV/661031214;FBDV/iPhone14,7]`],
    ['Facebook', `${ANDROID} [FB_IAB/FB4A;FBAV/490.0.0.55.109;]`],
    ['TikTok', `${IPHONE} Mobile/22B83 musical_ly_37.2.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/ru`],
    ['TikTok', `${ANDROID} trill_370204 BytedanceWebview/d8a21c6`],
    // A window of an app that is not known by name.
    ['', ANDROID],
])('%s window', (app, userAgent) => {
    expect(embeddingApp(userAgent)).toBe(app);
});

it.each([
    ['Safari', `${IPHONE} Version/18.1 Mobile/15E148 Safari/604.1`],
    ['Chrome on iPhone', `${IPHONE} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1`],
    // Google works on a page added to the home screen, and it cannot be told from a window of an app.
    ['a page on the home screen of an iPhone', `${IPHONE} Mobile/15E148`],
    ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
    ['a computer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    ['no user agent', null],
])('%s is an ordinary browser', (_name, userAgent) => {
    expect(embeddingApp(userAgent)).toBeNull();
});
