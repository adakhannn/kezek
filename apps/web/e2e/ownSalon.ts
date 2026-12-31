import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { signInWithEmailSeed } from './authHelpers';
import { waitForHydration, type Browser, type Page } from './fixtures';
import { publishedWeek } from './flows';
import { getBaseUrl, readRequiredEnv } from './testEnv';

/** What a spec with a salon of its own needs in the environment. */
export const OWN_SALON_ENV = ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];

export type OwnSalon = { admin: SupabaseClient; bizId: string; slug: string; staffId: string; owner: string; master: string; client: string; visitId: string };

/** The local database past the row policies: rows a spec prepares or reads back. */
export function serviceClient(): SupabaseClient {
    return createClient(process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
        readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
}

/** The client of the seed and the number of their profile (scripts/e2e-seed.mjs). */
export const SEEDED_CLIENT = { id: 'e2e00000-0000-4000-8000-0000000000a3', phone: '+996700000003' };

/**
 * A person has at most five online visits ahead in a place and makes at most ten a day (docs/api/BOOKING_AND_CATALOG.md); the specs share the
 * client of the seed and book more. Takes away what they have booked online: the visits of the seed were not, and stay.
 */
export async function clearClientBookings(): Promise<void> {
    const { error } = await serviceClient().from('bookings').delete().eq('client_id', SEEDED_CLIENT.id).eq('created_via', 'online');
    if (error) throw new Error(`E2E bookings of the client: ${error.message}`);
}

/**
 * A salon of its own with one master and his visit that has begun and has no amount yet. A new one on every run: a section switched off
 * there, or a shift counted again, does not disturb the other specs. `client` names an account without a phone number.
 */
export async function createOwnSalon({ tag, name, master: masterName, visitor, client: clientName, startedMinAgo = 60 }: {
    tag: string; name: string; master: string; visitor: string; client?: string; startedMinAgo?: number;
}): Promise<OwnSalon> {
    const admin = serviceClient();
    const run = Date.now();
    const user = async (role: string, fullName: string) => {
        const email = `e2e-${tag}-${role}-${run}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, user_metadata: { full_name: fullName } });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        return { email, id: data.user.id };
    };
    const insert = async (table: string, row: Record<string, unknown> | Record<string, unknown>[], returns = false): Promise<string> => {
        const query = admin.from(table).insert(row);
        const { data, error } = returns ? await query.select('id').single() : await query.then((result) => ({ data: null, error: result.error }));
        if (error) throw new Error(`E2E ${table}: ${error.message}`);
        return (data as { id: string } | null)?.id ?? '';
    };
    const owner = await user('owner', 'E2E Владелец салона');
    const master = await user('master', masterName);
    const client = clientName ? (await user('client', clientName)).email : '';
    const slug = `e2e-${tag}-${run}`;
    const bizId = await insert('businesses', { name, slug, tz: 'Asia/Bishkek', is_approved: true, owner_id: owner.id, shift_open_radius_m: null }, true);
    const { data: role, error: roleError } = await admin.from('roles').select('id').eq('key', 'owner').single();
    if (roleError) throw new Error(`E2E roles: ${roleError.message}`);
    await insert('user_roles', { user_id: owner.id, biz_id: bizId, role_id: role.id });
    const branchId = await insert('branches', { biz_id: bizId, name: 'E2E Филиал', address: 'Бишкек, ул. Тестовая, 2', is_active: true }, true);
    const serviceId = await insert('services', { biz_id: bizId, branch_id: branchId, name_ru: 'Стрижка', duration_min: 30, price_from: 500, price_to: 500, active: true }, true);
    const staffId = await insert('staff', { biz_id: bizId, branch_id: branchId, full_name: masterName, is_active: true, user_id: master.id, email: master.email, percent_master: 60, percent_salon: 40 }, true);
    await insert('staff_branch_assignments', { biz_id: bizId, staff_id: staffId, branch_id: branchId, valid_from: '2026-01-01' });
    await insert('service_staff', { service_id: serviceId, staff_id: staffId, is_active: true });
    const intervals = [{ start: '00:00', end: '23:59' }];
    await insert('branch_working_hours', [0, 1, 2, 3, 4, 5, 6].map((day) => ({ biz_id: bizId, branch_id: branchId, day_of_week: day, intervals, breaks: [] })));
    await insert('staff_schedule_versions', publishedWeek({ biz_id: bizId, branch_id: branchId, staff_id: staffId }, intervals));
    // Not before today's midnight in Bishkek (UTC+6): the visit belongs to today's shift.
    const zone = 6 * 3_600_000;
    const midnight = Math.floor((Date.now() + zone) / 86_400_000) * 86_400_000 - zone;
    const start = Math.max(Date.now() - startedMinAgo * 60_000, midnight);
    const visitId = await insert('bookings', {
        biz_id: bizId, branch_id: branchId, service_id: serviceId, staff_id: staffId, client_name: visitor, client_phone: '+996700000301', status: 'confirmed',
        start_at: new Date(start).toISOString(), end_at: new Date(start + 30 * 60_000).toISOString(), source: 'dashboard',
    }, true);
    return { admin, bizId, slug, staffId, owner: owner.email, master: master.email, client, visitId };
}

/** A window of its own, signed in as this person. */
export async function pageOf(browser: Browser, email: string): Promise<Page> {
    const page = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();
    await signInWithEmailSeed(page, email);
    return page;
}

export async function openPage(page: Page, path: string): Promise<void> {
    await page.goto(path);
    await waitForHydration(page);
}
