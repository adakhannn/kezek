/** Two waits fit into the ten seconds Sentry gives a check. */
const PATIENCE_MS = 4000;

async function asks(url: string, key: string): Promise<boolean> {
    try {
        const response = await fetch(`${url}/rest/v1/categories?select=id&limit=1`, {
            headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: 'no-store', signal: AbortSignal.timeout(PATIENCE_MS),
        });
        return response.ok;
    } catch {
        return false;
    }
}

/**
 * For the uptime check (W-028): while the database is down nobody can book, but the page of the monitor opened as if all was well. One small
 * public question, as any page asks. Twice, because one lost answer is not a breakdown.
 */
export async function databaseAnswers(): Promise<boolean> {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return false;
    return await asks(url, key) || await asks(url, key);
}
