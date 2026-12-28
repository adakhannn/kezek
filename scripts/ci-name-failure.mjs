// node scripts/ci-name-failure.mjs <log file>
// The end of a failed check as an annotation of its job. GitHub shows the log of a job only to a signed-in reader and its
// annotations to everybody, so the reason of a failure is read without a login and without repeating the run on a laptop.
import fs from 'node:fs';

const file = process.argv[2] ?? '';
const lines = fs.existsSync(file)
    // eslint-disable-next-line no-control-regex -- the colours of a terminal
    ? fs.readFileSync(file, 'utf8').replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/).filter(line => line.trim() !== '')
    : ['The check wrote no log: a step before it failed.'];
const end = lines.slice(-30).map(line => line.slice(0, 600)).join('\n').slice(-3500);
console.log(`::error::${end.replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
