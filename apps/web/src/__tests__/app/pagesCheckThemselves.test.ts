import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A page answers for itself: it checks the person, or it reads nothing. The check of its layout does not count, because
 * Next renders the page apart from the layout and puts everything the page has read into the answer: the panel said
 * «Нужны права супер-админа», and the phones of the applicants stood in the source of that very page.
 */
const APP = join(process.cwd(), 'src/app');

const files = readdirSync(APP, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replace(/\\/g, '/'))
    .filter((name) => /(^|\/)(page|layout|template)\.tsx$/.test(name))
    .map((name) => ({ name, source: readFileSync(join(APP, name), 'utf8') }));

const ADMIN_CHECK = /refuseUnlessSuperAdmin\(|checkCurrentUserIsSuperAdmin\(|rpc\('is_super_admin'\)|read\w+ForCaller\(/;
const PERSON_CHECK = /getBizContextForManagers\(|getStaffPageContext\(|getStaffContext\(|getUserAndReadAhead\(|auth\.getUser\(/;

/** These draw a client component and nothing else: what they show comes from /api/admin/*, which checks every request. */
const ASKS_THE_API = [
    'admin/analytics/page.tsx',
    'admin/billing/[bizId]/page.tsx',
    'admin/billing/page.tsx',
    'admin/billing/settings/page.tsx',
    'admin/funnel-analytics/page.tsx',
    'admin/monitoring/page.tsx',
    'admin/performance/page.tsx',
    'admin/rankings/page.tsx',
    'admin/ratings-debug/page.tsx',
    'admin/role-applications/page.tsx',
    'admin/system-health/page.tsx',
];

/** Open to everybody on purpose. */
const OPEN = [
    'b/[slug]/page.tsx', // the public page of a place
    'r/[token]/page.tsx', // a review: the address itself is the key of one visit
    'top/page.tsx', // the public ranking
];

const adminPages = files.filter(({ name }) => /^admin\/(.*\/)?page\.tsx$/.test(name));

it('finds the pages', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(adminPages.map(({ name }) => name)).toEqual(expect.arrayContaining(['admin/page.tsx', ...ASKS_THE_API]));
});

it.each(adminPages.map(({ name, source }) => [name, source]))('%s checks the person itself or reads nothing', (name, source) => {
    if (ASKS_THE_API.includes(name)) expect(source).not.toMatch(/@\/lib\/(?!dateFormat)/);
    else expect(source).toMatch(ADMIN_CHECK);
});

it.each(files.filter(({ source }) => /\b(createSupabaseAdminClient|getServiceClient)\(/.test(source)).map(({ name, source }) => [name, source]))(
    '%s reads with the service client only for a person it has checked',
    (name, source) => {
        if (OPEN.includes(name)) return;
        expect(source).toMatch(name.startsWith('admin/') ? ADMIN_CHECK : PERSON_CHECK);
    },
);
