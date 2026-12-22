import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'OK', robots: { index: false, follow: false } };

/**
 * What Sentry Uptime gets for /api/health (the rewrite in next.config.ts). Pages run in their own Vercel function;
 * nothing called it between visits, so it stopped and the next visitor waited about 2.5 s for it to start
 * (measured 22 December 2026). The check every five minutes now reaches a page: it keeps that function started and
 * sees when pages, not only API routes, stop answering. Nothing is read here beyond what the root layout reads.
 */
export default function UptimePage() {
    return <p className="p-6">OK</p>;
}
