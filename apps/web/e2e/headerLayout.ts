import { expect, type Page } from '@playwright/test';

/**
 * The narrowest phone with the longest language name: the logo, the language and the menu stand side
 * by side inside the screen, and nothing makes the page scroll sideways.
 */
export async function expectHeaderFitsNarrowPhone(page: Page, path: string): Promise<void> {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${path}?lang=ky`);

    const header = page.locator('header').first();
    const language = header.getByTestId('language-trigger');
    await expect(language).toHaveText('Кыргызча');

    const controls = [header.getByRole('link').first(), language, header.locator('button:visible').last()];
    let right = 0;
    for (const control of controls) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(right);
        right = box!.x + box!.width;
    }
    expect(right).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}
