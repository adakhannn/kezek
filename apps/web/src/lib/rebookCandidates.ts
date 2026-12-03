import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';
import {
    REBOOK_CANDIDATES_DEFAULT_LIMIT,
    REBOOK_CANDIDATES_MAX_LIMIT,
    resolveRebookPreset,
    type RebookCandidate,
    type RebookCatalog,
    type RebookPreset,
    type RebookVisit,
    type RebookVisitService,
} from '@/lib/rebookPreset';
import type { DbClient } from '@/lib/supabaseTypes';

// The pure rule and the types live in rebookPreset.ts (client components import them too).
export * from '@/lib/rebookPreset';

/** How many recent completed visits are looked at for distinct combinations. */
const RECENT_VISITS_SCAN = 50;

type CatalogResult = { ok: true; catalog: RebookCatalog } | { ok: false; error: unknown };

/**
 * Reads what the booking form would show for the businesses of these visits (anon client: RLS shows
 * only approved businesses, active branches/services/masters).
 */
export async function readRebookCatalog(anon: DbClient, visits: RebookVisit[]): Promise<CatalogResult> {
    const bizIds = [...new Set(visits.map((visit) => visit.business.id))];
    const serviceIds = [...new Set(visits.flatMap((visit) => visit.serviceIds))];
    const branchIds = [...new Set(visits.flatMap((visit) => (visit.branch ? [visit.branch.id] : [])))];
    const staffIds = [...new Set(visits.flatMap((visit) => (visit.staff ? [visit.staff.id] : [])))];
    const empty: RebookCatalog = {
        bookableBusinessIds: new Set(), activeServices: new Map(), activeBranchIds: new Set(),
        bookableStaff: new Map(), staffServices: new Set(),
    };
    if (bizIds.length === 0) return { ok: true, catalog: empty };

    const none = Promise.resolve({ data: [] as never[], error: null });
    const [bookable, servicesResult, branchesResult, staffResult, staffServicesResult, ...hiddenResults] = await Promise.all([
        loadBookableBusinessIds(anon),
        serviceIds.length
            ? anon.from('services').select('id, branch_id').in('id', serviceIds).eq('active', true)
            : none,
        branchIds.length
            ? anon.from('branches').select('id').in('id', branchIds).eq('is_active', true)
            : none,
        staffIds.length
            ? anon.from('staff').select('id, branch_id').in('id', staffIds).eq('is_active', true)
            : none,
        staffIds.length && serviceIds.length
            ? anon.from('service_staff').select('service_id, staff_id').in('staff_id', staffIds).in('service_id', serviceIds).eq('is_active', true)
            : none,
        // Masters over the plan's active-master limit take no online bookings (as on the business page).
        ...bizIds.map((bizId) => anon.rpc('online_hidden_staff_ids', { p_biz: bizId })),
    ]);
    if (!bookable.ok) return { ok: false, error: bookable.error };
    for (const result of [servicesResult, branchesResult, staffResult, staffServicesResult]) {
        if (result.error) return { ok: false, error: result.error };
    }
    // As on the business page: a failed hidden-masters read shows every master; the slots and the
    // booking command still leave hidden masters out.
    const hidden = new Set(hiddenResults.flatMap((result) => (!result.error && Array.isArray(result.data) ? result.data.map(String) : [])));

    const services = (servicesResult.data ?? []) as Array<{ id: string; branch_id: string }>;
    const branches = (branchesResult.data ?? []) as Array<{ id: string }>;
    const staff = (staffResult.data ?? []) as Array<{ id: string; branch_id: string }>;
    const pairs = (staffServicesResult.data ?? []) as Array<{ service_id: string; staff_id: string }>;
    return {
        ok: true,
        catalog: {
            bookableBusinessIds: new Set(bookable.ids),
            activeServices: new Map(services.map((row) => [row.id, row.branch_id])),
            activeBranchIds: new Set(branches.map((row) => row.id)),
            bookableStaff: new Map(staff.filter((row) => !hidden.has(row.id)).map((row) => [row.id, row.branch_id])),
            staffServices: new Set(pairs.map((row) => `${row.service_id}:${row.staff_id}`)),
        },
    };
}

export type RebookPresetsResult = { ok: true; presets: Map<string, RebookPreset | null> } | { ok: false; error: unknown };

export async function resolveRebookPresets(anon: DbClient, visits: RebookVisit[]): Promise<RebookPresetsResult> {
    const read = await readRebookCatalog(anon, visits);
    if (!read.ok) return read;
    return { ok: true, presets: new Map(visits.map((visit) => [visit.bookingId, resolveRebookPreset(visit, read.catalog)])) };
}

function comboKey(visit: RebookVisit): string {
    return [visit.business.id, visit.staff?.id ?? '', [...new Set(visit.serviceIds)].sort().join(',')].join('|');
}

/**
 * The «Записаться снова» block: the latest distinct (business, master, services) combinations that
 * can still be booked or opened. `visits` must be newest first.
 */
export function pickRebookCandidates(
    visits: RebookVisit[],
    presets: Map<string, RebookPreset | null>,
    limit = REBOOK_CANDIDATES_DEFAULT_LIMIT,
): RebookCandidate[] {
    const seen = new Set<string>();
    const result: RebookCandidate[] = [];
    for (const visit of visits) {
        if (result.length >= limit) break;
        const key = comboKey(visit);
        if (seen.has(key)) continue;
        seen.add(key);
        const preset = presets.get(visit.bookingId);
        if (!preset) continue;
        const byId = new Map(visit.services.map((service) => [service.id, service]));
        const services = preset.action === 'business_page'
            ? visit.services
            : preset.serviceIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
        result.push({
            booking_id: visit.bookingId,
            last_visit_at: visit.startAt,
            action: preset.action,
            business: { ...visit.business, tz: visit.business.tz ?? null },
            branch: visit.branch,
            staff: visit.staff,
            staff_available: preset.staffId !== null,
            services,
            preset: { branch_id: preset.branchId, staff_id: preset.staffId, service_ids: preset.serviceIds },
            web_path: preset.webPath,
        });
    }
    return result;
}

type One<T> = T | T[] | null | undefined;
function first<T>(value: One<T>): T | null {
    if (!value) return null;
    return Array.isArray(value) ? (value[0] ?? null) : value;
}

/** A completed-visit row as the cabinet and the endpoint read it (client's own RLS client). */
export type RebookVisitRow = {
    id: string;
    status?: string | null;
    start_at: string;
    service_id?: string | null;
    booking_services?: Array<{ service_id?: string | null; order_index?: number | null; service?: One<RebookVisitService & { id: string }> }> | null;
    services?: One<RebookVisitService>;
    staff?: One<{ id: string; full_name: string }>;
    branches?: One<{ id: string; name: string }>;
    businesses?: One<{ id: string; name: string; slug: string; tz?: string | null }>;
};

/** Visit rows → visits; rows without a business are skipped. */
export function toRebookVisits(rows: RebookVisitRow[]): RebookVisit[] {
    return rows.flatMap((row) => {
        const business = first(row.businesses);
        if (!business?.id || !business.slug) return [];
        const items = [...(row.booking_services ?? [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
        const fromItems = items.flatMap((item) => {
            const service = first(item.service);
            const id = item.service_id ?? service?.id ?? null;
            return id ? [{ id, service }] : [];
        });
        const legacy = first(row.services);
        const entries = fromItems.length
            ? fromItems
            : row.service_id || legacy?.id ? [{ id: (row.service_id ?? legacy?.id) as string, service: legacy }] : [];
        const branch = first(row.branches);
        const staff = first(row.staff);
        return [{
            bookingId: row.id,
            startAt: row.start_at,
            business: { id: business.id, slug: business.slug, name: business.name, tz: business.tz ?? null },
            branch: branch ? { id: branch.id, name: branch.name } : null,
            staff: staff ? { id: staff.id, full_name: staff.full_name } : null,
            serviceIds: entries.map((entry) => entry.id),
            services: entries.flatMap((entry) => (entry.service
                ? [{ id: entry.id, name_ru: entry.service.name_ru, name_ky: entry.service.name_ky ?? null, name_en: entry.service.name_en ?? null }]
                : [])),
        }];
    });
}

export const REBOOK_VISIT_SELECT = `
      id, status, start_at, service_id,
      booking_services (service_id, order_index, service:services (id, name_ru, name_ky, name_en)),
      services:services!bookings_service_id_fkey ( id, name_ru, name_ky, name_en ),
      staff:staff!bookings_staff_id_fkey ( id, full_name ),
      branches:branches!bookings_branch_id_fkey ( id, name ),
      businesses:businesses!bookings_biz_id_fkey ( id, name, slug, tz )
    `;

export type RebookCandidatesResult =
    | { ok: true; candidates: RebookCandidate[] }
    | { ok: false; error: 'internal'; status: 500; message: string };

/** GET /api/mobile/rebook-candidates: the client's own completed visits only (client_id = user). */
export async function listRebookCandidates({
    client,
    anon,
    userId,
    limit = REBOOK_CANDIDATES_DEFAULT_LIMIT,
}: {
    client: DbClient;
    anon: DbClient;
    userId: string;
    limit?: number;
}): Promise<RebookCandidatesResult> {
    const { data, error } = await client
        .from('bookings')
        .select(REBOOK_VISIT_SELECT)
        .eq('client_id', userId)
        .eq('status', 'paid')
        .order('start_at', { ascending: false })
        .limit(RECENT_VISITS_SCAN);
    if (error) {
        return { ok: false, error: 'internal', status: 500, message: reportDatabaseError('RebookCandidates', error) };
    }
    const visits = toRebookVisits((data ?? []) as unknown as RebookVisitRow[]);
    const resolved = await resolveRebookPresets(anon, visits);
    if (!resolved.ok) {
        return { ok: false, error: 'internal', status: 500, message: reportDatabaseError('RebookCandidates', resolved.error) };
    }
    return { ok: true, candidates: pickRebookCandidates(visits, resolved.presets, limit) };
}

export function parseRebookLimit(value: string | null): number {
    const parsed = value === null ? NaN : Number(value);
    if (!Number.isInteger(parsed)) return REBOOK_CANDIDATES_DEFAULT_LIMIT;
    return Math.min(REBOOK_CANDIDATES_MAX_LIMIT, Math.max(1, parsed));
}
