/**
 * @jest-environment node
 *
 * Sentry Uptime asks /api/health and must reach a page (app/uptime/page.tsx), so the function of the pages stays
 * started between visits; every other client keeps the JSON of the health route.
 */
jest.mock('@sentry/nextjs', () => ({ withSentryConfig: (config: unknown) => config }));

type Rewrite = { source: string; destination: string; has?: { type: string; key: string; value: string }[] };

test('only the uptime bot is sent from the health route to a page', async () => {
    const config = (await import('../../../next.config')).default as {
        rewrites: () => Promise<{ beforeFiles: Rewrite[]; afterFiles: Rewrite[] }>;
    };
    const { beforeFiles, afterFiles } = await config.rewrites();
    const rule = beforeFiles.find(({ source }) => source === '/api/health');
    const agent = new RegExp(`^${rule?.has?.[0].value}$`);

    expect(rule).toMatchObject({ destination: '/uptime', has: [{ type: 'header', key: 'user-agent' }] });
    expect(agent.test('SentryUptimeBot/1.0 (+https://docs.sentry.io/product/monitors-and-alerts/monitors/uptime-monitoring/)')).toBe(true);
    expect(agent.test('Mozilla/5.0 (Windows NT 10.0) Chrome/140.0')).toBe(false);
    expect(afterFiles).toEqual([{ source: '/favicon.ico', destination: '/favicon-48.png' }]);
});
