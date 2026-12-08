/**
 * One lead time for every start time a client sees (client direction C, package S): the time step of
 * the website and the app filters with BOOKING_MIN_LEAD_MIN, and the public availability SQL
 * (get_public_branch_starts_v1) hard-codes the same minutes. This test fails when they drift apart.
 */
import fs from 'node:fs';
import path from 'node:path';

import { BOOKING_MIN_LEAD_MIN } from '@core-domain/schedule';

const migrations = path.resolve(__dirname, '../../../../../supabase/migrations');

function latestDefinition(name: string): string {
    const files = fs.readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort();
    let body = '';
    for (const file of files) {
        const sql = fs.readFileSync(path.join(migrations, file), 'utf8');
        const start = sql.search(new RegExp(`create (or replace )?function public\\.${name}\\(`, 'i'));
        if (start >= 0) body = sql.slice(start, sql.indexOf('$function$;', start));
    }
    return body;
}

describe('booking lead time parity', () => {
    it('is 30 minutes', () => {
        expect(BOOKING_MIN_LEAD_MIN).toBe(30);
    });

    it('matches the public availability SQL', () => {
        const body = latestDefinition('get_public_branch_starts_v1');
        expect(body).not.toBe('');
        const leads = [...body.matchAll(/now\(\) \+ interval '(\d+) minutes'/g)].map((match) => Number(match[1]));
        expect(leads).toEqual([BOOKING_MIN_LEAD_MIN]);
    });
});
