/**
 * Renders docs/brand/og.html into apps/web/public/og.png (1200 × 630), the picture of a link in WhatsApp and Telegram.
 * Run it after a change of the name, the logo or the text: node scripts/render-og-image.mjs
 * Needs an installed Edge or Chrome (the CHANNEL variable: msedge by default, chrome).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(root, 'apps/web/package.json'))('@playwright/test');
const target = path.join(root, 'apps/web/public/og.png');

const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge' });
try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(root, 'docs/brand/og.html')).href);
    await page.evaluate('document.fonts.ready');
    await page.screenshot({ path: target });
} finally {
    await browser.close();
}
console.log(`Rendered ${path.relative(root, target)}`);
