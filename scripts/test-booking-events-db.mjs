// Booking history and cancellation rules on the full migration chain (docs/BOOKING_CANCELLATION.md): runs
// scripts/booking-events-checks.sql and scripts/booking-cancel-requests-checks.sql, each in a transaction that is rolled back. Local stack only (the guard of
// run-sql-tests.mjs); KEZEK_PSQL_DOCKER=<db container> runs psql inside that container. CI: db_bootstrap.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

import { refuseTarget } from './run-sql-tests.mjs';

const container = process.env.KEZEK_PSQL_DOCKER;
const target = process.env.SUPABASE_DB_URL;
if (!container) {
    if (!target || !target.trim()) throw new Error('SUPABASE_DB_URL is required (a local stack).');
    const refusal = refuseTarget(target, process.env);
    if (refusal) throw new Error(refusal);
} else if (!/^[a-z0-9_.-]+$/i.test(container)) {
    throw new Error('KEZEK_PSQL_DOCKER must be a container name');
}
const [command, prefix] = container
    ? ['docker', ['exec', '-i', '-e', 'PGCLIENTENCODING=UTF8', container, 'psql', '-U', 'postgres', '-d', 'postgres']]
    : ['psql', [`--dbname=${target}`]];
// Each file creates its own synthetic business: they run apart, and both roll back. The second one opens and rolls back
// its own transaction (it is the prod probe as it stands).
for (const [file, ownTransaction] of [['booking-events-checks.sql', false], ['booking-cancel-requests-checks.sql', true]]) {
    const checks = fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const result = spawnSync(command, [...prefix, '-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1'], {
        input: ownTransaction ? checks : `begin;\n${checks}\nrollback;\n`, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
        console.error(file, result.stderr || result.error);
        process.exit(1);
    }
}
console.log('Booking history and cancellation checks passed.');
