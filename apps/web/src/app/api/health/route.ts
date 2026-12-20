export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The uptime check (Sentry Uptime). It used to load the home page every minute, a full render
// each time (about 0.15 s of Vercel Active CPU, ~3.5 min a day); this answers from the function
// itself: no database, no session. Contract in docs/api/OPERATIONS_AND_TELEMETRY.md.
export function GET(): Response {
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
