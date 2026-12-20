/** @jest-environment node */
import { GET } from '@/app/api/health/route';

test('the uptime check answers ok without caching', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true });
});
