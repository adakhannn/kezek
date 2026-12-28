/**
 * Draws every picture of the Kelchi mark: the masters in docs/brand (*.svg), the icons, the link card and the QR
 * poster of the site, the icon, the splash and the notification icon of the app, the avatar for the social networks
 * and the sign to print (docs/brand/avatar.png, docs/brand/sign-a4.pdf). Run it after a change of the
 * mark, the name, a colour or a text of docs/brand/*.html, look at the pictures, then commit them:
 *   node scripts/render-brand-images.mjs          everything
 *   node scripts/render-brand-images.mjs og qr    only the pictures whose path contains one of the words
 * The rules of the mark are in docs/brand/README.md. Needs an installed Edge or Chrome (CHANNEL: msedge by default).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(root, 'apps/web/package.json'))('@playwright/test');

const VIOLET = '#6d35d0';
const AMBER = '#ffb547';
const DEEP = '#3f1a8f';
const WHITE = '#ffffff';
const INK = '#0e1014';
/** The ink of the app, which has only the dark theme. */
const APP_INK = '#f1f3f6';

/** The sign in a 512 box: the strings on a nail, the plate, the letter K as a wink and a smile. */
const sign = ({ line, plate = AMBER, face = DEEP }) =>
    `<path d="M129 199L256 86L355 175" fill="none" stroke="${line}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<g transform="rotate(-6 256 318)"><rect x="71" y="178" width="370" height="280" rx="62" fill="${plate}"/>` +
    `<path d="M192 222V308M320 222L258 265L320 308M163 354A106 106 0 0 0 349 354" fill="none" stroke="${face}" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/></g>` +
    `<circle cx="256" cy="86" r="31" fill="${line}"/>`;

/** Under 40 px the strings are lost: only the face, on the plate itself. */
const small = `<rect width="512" height="512" rx="104" fill="${AMBER}"/><path d="M147 125V271M365 125L261 198L365 271M102 338A172 172 0 0 0 410 338" fill="none" stroke="${DEEP}" stroke-width="66" stroke-linecap="round" stroke-linejoin="round"/>`;

/** The sign in one colour, the face cut out: Android paints its small icons from the alpha alone. */
const mono = (color) => `<defs><mask id="face"><rect width="512" height="512" fill="#000"/>${sign({ line: '#fff', plate: '#fff', face: '#000' })}</mask></defs><rect width="512" height="512" fill="${color}" mask="url(#face)"/>`;

/** «Kelchi» in Geist Bold, as outlines: 2800 × 760 units. */
export const WORD = 'M74 0L74 -710L226 -710L226 -400L484 -710L661 -710L400 -397L677 0L504 0L300 -295L226 -209L226 0L74 0ZM912 12C857 12 809 1 769 -22C729 -45 697 -78 675 -120C653 -162 642 -211 642 -268C642 -325 653 -374 675 -415C697 -457 729 -490 769 -513C809 -536 856 -548 911 -548C964 -548 1010 -536 1050 -513C1089 -490 1119 -456 1141 -413C1163 -370 1174 -318 1174 -258L1174 -228L797 -228C799 -185 810 -154 831 -133C852 -112 880 -102 915 -102C940 -102 961 -107 978 -118C995 -129 1007 -145 1015 -167L1166 -158C1152 -105 1122 -63 1077 -33C1031 -3 976 12 912 12ZM797 -320L1020 -320C1018 -359 1007 -389 987 -408C967 -427 942 -437 911 -437C879 -437 853 -427 833 -406C813 -386 801 -357 797 -320ZM1381 0C1337 0 1302 -11 1278 -33C1253 -55 1241 -91 1241 -140L1241 -710L1391 -710L1391 -156C1391 -140 1394 -129 1402 -122C1409 -115 1420 -112 1434 -112L1470 -112L1470 0L1381 0ZM1757 12C1702 12 1655 1 1614 -22C1573 -45 1542 -78 1519 -120C1496 -162 1485 -211 1485 -268C1485 -325 1496 -374 1519 -415C1542 -457 1573 -490 1614 -513C1655 -536 1702 -548 1757 -548C1804 -548 1847 -540 1885 -523C1922 -506 1953 -482 1976 -451C1999 -420 2014 -382 2019 -338L1864 -331C1859 -364 1848 -389 1829 -406C1810 -423 1786 -432 1757 -432C1720 -432 1691 -418 1670 -389C1649 -360 1639 -320 1639 -268C1639 -216 1649 -175 1670 -146C1691 -117 1720 -103 1757 -103C1786 -103 1810 -112 1829 -129C1848 -147 1860 -174 1864 -210L2019 -204C2014 -160 2001 -122 1978 -89C1955 -57 1924 -32 1887 -14C1849 3 1806 12 1757 12ZM2072 0L2072 -710L2222 -710L2222 -411L2202 -411C2207 -442 2218 -468 2233 -488C2249 -508 2269 -523 2292 -533C2316 -543 2342 -548 2370 -548C2410 -548 2443 -539 2470 -522C2497 -505 2517 -481 2530 -450C2544 -419 2551 -384 2551 -345L2551 0L2401 0L2401 -309C2401 -349 2395 -379 2382 -399C2370 -419 2349 -429 2320 -429C2289 -429 2265 -419 2248 -398C2231 -377 2222 -346 2222 -305L2222 0L2072 0ZM2647 0L2647 -536L2796 -536L2797 0L2647 0ZM2644 -602L2644 -722L2799 -722L2799 -602L2644 -602Z';

const svg = (viewBox, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${inner}</svg>`;
const tile = (inner, { radius = 0, scale = 1 } = {}) =>
    svg('0 0 512 512', `<rect width="512" height="512" rx="${radius}" fill="${VIOLET}"/>${centred(inner, scale)}`);
/** The sign is 412 high with its middle at 267: scaled about that middle, it stays in the middle of the box. */
const centred = (inner, scale) => (scale === 1 ? inner : `<g transform="translate(256 256) scale(${scale}) translate(-256 -267)">${inner}</g>`);
/** The whole logo in a 157 × 48 box: the sign, then the word. */
const logo = ({ line, word }) => svg('0 0 157 48', `<svg width="44" height="48" viewBox="56 40 404 440">${sign({ line })}</svg><svg x="55" y="10.4" width="101.4" height="27.5" viewBox="40 -735 2800 760"><path d="${WORD}" fill="${word}"/></svg>`);

const MASTERS = {
    'mark.svg': tile(sign({ line: WHITE }), { radius: 116 }),
    'mark-small.svg': svg('0 0 512 512', small),
    'mark-one-colour.svg': svg('0 0 512 512', mono(INK)),
    'sign-on-light.svg': svg('56 40 404 440', sign({ line: VIOLET })),
    'sign-on-dark.svg': svg('56 40 404 440', sign({ line: WHITE })),
    'word.svg': svg('40 -735 2800 760', `<path d="${WORD}" fill="${INK}"/>`),
    'logo-on-light.svg': logo({ line: VIOLET, word: INK }),
    'logo-on-dark.svg': logo({ line: WHITE, word: WHITE }),
};

const appSign = svg('56 40 404 440', sign({ line: WHITE }));
const appLogo = logo({ line: WHITE, word: APP_INK });
const WEB = 'apps/web/public';
const APP = 'apps/mobile/assets';
/** [file, width, height, drawing or page, scale]: the drawing is stretched to the picture, so their proportions are the same. The scale is for print. */
const PICTURES = [
    [`${WEB}/icon-192.png`, 192, 192, MASTERS['mark.svg']],
    [`${WEB}/icon-512.png`, 512, 512, MASTERS['mark.svg']],
    [`${WEB}/icon-maskable-512.png`, 512, 512, tile(sign({ line: WHITE }), { scale: 0.82 })],
    [`${WEB}/apple-touch-icon.png`, 180, 180, tile(sign({ line: WHITE }), { scale: 0.94 })],
    [`${WEB}/favicon-48.png`, 48, 48, MASTERS['mark-small.svg']],
    [`${WEB}/logo.png`, 1001, 271, svg('0 0 1001 271', `<svg x="98" y="12" width="805" height="247" viewBox="0 0 157 48">${MASTERS['logo-on-light.svg']}</svg>`)],
    [`${WEB}/og.png`, 1200, 630, 'og.html'],
    [`${WEB}/qr-template.png`, 1024, 1536, 'qr-poster.html', 2],
    // The cover of «Салон «Пример»» (docs/EXAMPLE_PLACE.md): drawn by hand, the mirror and the chair stay in a square crop.
    [`${WEB}/for-business/example-cover.png`, 1280, 720, readFileSync(path.join(root, 'docs/brand/example-cover.svg'), 'utf8')],
    [`${APP}/icon.png`, 1024, 1024, tile(sign({ line: WHITE }), { scale: 0.94 })],
    [`${APP}/adaptive-icon.png`, 1024, 1024, svg('0 0 512 512', centred(sign({ line: WHITE }), 0.63))],
    [`${APP}/adaptive-icon-mono.png`, 1024, 1024, svg('0 0 512 512', centred(mono(WHITE), 0.63))],
    [`${APP}/splash-icon.png`, 1024, 1024, svg('0 0 512 512', centred(sign({ line: WHITE }), 0.63))],
    [`${APP}/notification-icon.png`, 96, 96, svg('36 47 440 440', mono(WHITE))],
    [`${APP}/favicon.png`, 48, 48, MASTERS['mark-small.svg']],
    // The networks cut a photo into a circle: the sign is smaller, so that the corners of the plate keep their distance.
    ['docs/brand/avatar.png', 1080, 1080, tile(sign({ line: WHITE }), { scale: 0.82 })],
    ...[1, 2, 3].flatMap((n) => [
        [`${APP}/logo-mark${n > 1 ? `@${n}x` : ''}.png`, 52 * n, 56 * n, appSign],
        [`${APP}/logo-wordmark${n > 1 ? `@${n}x` : ''}.png`, 157 * n, 48 * n, appLogo],
    ]),
];

/** [file, page]: a sheet of paper, the size comes from the page itself. */
const SHEETS = [['docs/brand/sign-a4.pdf', 'sign-a4.html']];

const only = process.argv.slice(2);
const wanted = (file) => only.length === 0 || only.some((word) => file.includes(word));

mkdirSync(path.join(root, 'docs/brand'), { recursive: true });
for (const [name, text] of Object.entries(MASTERS)) {
    if (wanted(`docs/brand/${name}`)) writeFileSync(path.join(root, 'docs/brand', name), `${text}\n`);
}

const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge' });
try {
    for (const [file, width, height, drawing, scale = 1] of PICTURES.filter(([name]) => wanted(name))) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
        if (drawing.endsWith('.html')) await page.goto(pathToFileURL(path.join(root, 'docs/brand', drawing)).href);
        else await page.setContent(`<style>body{margin:0}body>svg{display:block;width:${width}px;height:${height}px}</style>${drawing}`);
        await page.evaluate('document.fonts.ready');
        await page.screenshot({ path: path.join(root, file), omitBackground: true });
        await page.close();
        console.log(`${file} ${width * scale}×${height * scale}`);
    }
    for (const [file, source] of SHEETS.filter(([name]) => wanted(name))) {
        const page = await browser.newPage();
        await page.goto(pathToFileURL(path.join(root, 'docs/brand', source)).href);
        await page.evaluate('document.fonts.ready');
        await page.pdf({ path: path.join(root, file), printBackground: true, preferCSSPageSize: true });
        await page.close();
        console.log(file);
    }
} finally {
    await browser.close();
}
