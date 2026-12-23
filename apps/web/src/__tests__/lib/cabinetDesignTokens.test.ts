import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * The cabinet is drawn with the design tokens of globals.css (audit U14): a raw grey or indigo needs a
 * second class for the dark theme, and the two drift apart. New screens follow the tokens.
 */
const APP = join(__dirname, '../../app');
const RAW = /(?:bg|text|border|ring|divide|from|via|to|outline|accent)-(?:gray|slate|zinc|neutral|indigo)-\d{2,3}/g;
/** Panels that are dark in both themes: light text on them is not a theme pair. The tint is the owner home's tile. */
const ALLOWED: Record<string, number> = {
    'dashboard/components/home/DashboardHomeHero.tsx': 3,
    'dashboard/components/home/dashboardHomeViewModel.tsx': 2,
    'dashboard/staff/[id]/schedule/StaffSchedulePageClient.tsx': 2,
    'dashboard/staff/[id]/slots/page.tsx': 1,
};

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
        return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
    });
}

test('the owner and master screens use tokens, not raw greys and indigo', () => {
    const found: Record<string, number> = {};
    for (const file of [...sources(join(APP, 'dashboard')), ...sources(join(APP, 'staff'))]) {
        const count = readFileSync(file, 'utf8').match(RAW)?.length ?? 0;
        if (count) found[relative(APP, file).split(sep).join('/')] = count;
    }
    expect(found).toEqual(ALLOWED);
});

/** Tailwind 4 keeps the comma: `grid-cols-[2fr,1fr]` is no track list, and the grid falls into one column (B-050). */
test('grid tracks are divided with an underscore, not with a comma', () => {
    const outsideFunctions = (tracks: string): string => {
        const next = tracks.replace(/\([^()]*\)/g, '');
        return next === tracks ? tracks : outsideFunctions(next);
    };
    const broken = [...sources(APP), ...sources(join(APP, '../components'))].filter((file) =>
        [...readFileSync(file, 'utf8').matchAll(/grid-(?:cols|rows)-\[([^\]]+)\]/g)].some(([, tracks]) => outsideFunctions(tracks).includes(',')));
    expect(broken).toEqual([]);
});
