import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';
import type { DbTableClient } from '@/lib/supabaseTypes';
import { todayDateString } from '@/lib/time';
import { soldPackageKind, soldPackageStatus, type SoldPackageStatus, type VisitPackageKind } from '@/lib/visitPackagesService';

type UserLike = {
    id: string;
};

type PackagesAdminLike = DbTableClient;

type VisitPackageRow = {
    id: string;
    /** Nullable in the schema (20261219090000); here always the signed-in client. */
    client_id: string | null;
    plan_id: string;
    remaining_visits: number;
    valid_until: string;
    purchased_at: string;
    created_at: string;
    visits_total: number | null;
    sale_price: number | string | null;
    // The terms as sold (20261227090000, D1).
    kind: string | null;
    service_id: string | null;
    branch_ids: string[] | null;
    discount_type: string | null;
    discount_value: number | string | null;
    plan_name_ru: string | null;
    plan_name_ky: string | null;
    plan_name_en: string | null;
    cancelled_at: string | null;
};

type VisitPackagePlanRow = {
    id: string;
    biz_id: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    visit_count: number;
};

const DAY_MS = 86_400_000;

export type MyVisitPackage = {
    id: string;
    plan_id: string;
    plan_name_ru: string | null;
    plan_name_ky: string | null;
    plan_name_en: string | null;
    biz_id: string | null;
    biz_name: string | null;
    /** The business IANA time zone: valid_until is its calendar day. */
    timezone: string;
    /** Null: every branch of the business. */
    branches: Array<{ id: string; name: string }> | null;
    /** Null: any service. */
    service: { id: string; name_ru: string; name_ky: string | null; name_en: string | null } | null;
    kind: VisitPackageKind;
    /** Only meaningful for a discount card. */
    discount_type: 'percent' | 'fixed_price' | null;
    discount_value: number | null;
    remaining_visits: number;
    visits_total: number | null;
    valid_until: string;
    purchased_at: string;
    created_at: string;
    status: SoldPackageStatus;
    /** status === 'active' (ARCH-11: visits left and valid_until not before today in the business time zone). */
    is_active: boolean;
    /** Deprecated: the plan's live visit count; render visits_total. */
    plan_visit_count: number | null;
};

export type MeVisitPackagesResult =
    | {
          ok: true;
          data: { packages: MyVisitPackage[] };
      }
    | {
          ok: false;
          error: 'server';
          message: string;
          details?: unknown;
          status: number;
      };

export async function listCurrentUserVisitPackages({
    admin,
    user,
    includeAll,
    now = new Date(),
}: {
    admin: PackagesAdminLike;
    user: UserLike;
    includeAll: boolean;
    now?: Date;
}): Promise<MeVisitPackagesResult> {
    const fallback = serverBookingRu['server.booking.packagesLoadFailed'];
    let query = admin
        .from('client_visit_packages')
        .select('id, client_id, plan_id, remaining_visits, valid_until, purchased_at, created_at, visits_total, sale_price, kind, service_id, branch_ids, discount_type, discount_value, plan_name_ru, plan_name_ky, plan_name_en, cancelled_at')
        .eq('client_id', user.id)
        .order('valid_until', { ascending: true });

    if (!includeAll) {
        // Coarse pre-filter: "today" in any business zone is at most a day behind the UTC date.
        // The exact per-business check is `status` below.
        const earliestToday = new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10);
        query = query.gte('valid_until', earliestToday).gt('remaining_visits', 0).is('cancelled_at', null) as typeof query;
    }

    const { data, error } = await query;
    if (error) {
        return { ok: false, error: 'server', message: reportDatabaseError('MeVisitPackages', error, fallback), status: 500 };
    }
    const rows = (data ?? []) as unknown as VisitPackageRow[];

    const planIds = [...new Set(rows.map((row) => row.plan_id))];
    if (planIds.length === 0) {
        return { ok: true, data: { packages: [] } };
    }

    try {
        const { data: planRows, error: planError } = (await admin
            .from('visit_package_plans')
            .select('id, biz_id, name_ru, name_ky, name_en, visit_count')
            .in('id', planIds)) as { data: VisitPackagePlanRow[] | null; error: unknown };
        if (planError) throw planError;
        const planMap = new Map((planRows ?? []).map((plan) => [plan.id, plan] as const));

        const bizIds = [...new Set((planRows ?? []).map((plan) => plan.biz_id).filter(Boolean))];
        const branchIds = [...new Set(rows.flatMap((row) => row.branch_ids ?? []))];
        const serviceIds = [...new Set(rows.map((row) => row.service_id).filter((id): id is string => Boolean(id)))];
        const [bizResult, branchResult, serviceResult] = await Promise.all([
            bizIds.length ? admin.from('businesses').select('id, name, tz').in('id', bizIds) : Promise.resolve({ data: [], error: null }),
            branchIds.length ? admin.from('branches').select('id, name').in('id', branchIds) : Promise.resolve({ data: [], error: null }),
            serviceIds.length
                ? admin.from('services').select('id, name_ru, name_ky, name_en').in('id', serviceIds)
                : Promise.resolve({ data: [], error: null }),
        ]);
        for (const result of [bizResult, branchResult, serviceResult]) if (result.error) throw result.error;
        const bizMap = new Map(
            ((bizResult.data ?? []) as Array<{ id: string; name: string | null; tz: string | null }>).map((biz) => [biz.id, biz] as const),
        );
        const branchMap = new Map(((branchResult.data ?? []) as Array<{ id: string; name: string | null }>).map((b) => [b.id, b.name ?? ''] as const));
        const serviceMap = new Map(
            ((serviceResult.data ?? []) as Array<{ id: string; name_ru: string | null; name_ky: string | null; name_en: string | null }>).map(
                (service) => [service.id, service] as const,
            ),
        );

        const packages: MyVisitPackage[] = rows.map((row) => {
            const plan = planMap.get(row.plan_id);
            const biz = plan ? bizMap.get(plan.biz_id) : undefined;
            const timezone = resolveBusinessTimeZone(biz?.tz ?? null);
            const today = todayDateString(timezone, now);
            const status = soldPackageStatus(row, today);
            const service = row.service_id ? serviceMap.get(row.service_id) : undefined;
            const snapshot = Boolean(row.plan_name_ru);
            return {
                id: row.id,
                plan_id: row.plan_id,
                plan_name_ru: row.plan_name_ru ?? plan?.name_ru ?? null,
                plan_name_ky: snapshot ? row.plan_name_ky ?? null : plan?.name_ky ?? null,
                plan_name_en: snapshot ? row.plan_name_en ?? null : plan?.name_en ?? null,
                biz_id: plan?.biz_id ?? null,
                biz_name: biz?.name ?? null,
                timezone,
                branches: row.branch_ids?.length
                    ? row.branch_ids.map((id) => ({ id, name: branchMap.get(id) ?? '' })).filter((branch) => branch.name !== '')
                    : null,
                service: row.service_id && service
                    ? { id: row.service_id, name_ru: service.name_ru ?? '', name_ky: service.name_ky ?? null, name_en: service.name_en ?? null }
                    : null,
                kind: soldPackageKind(row),
                discount_type: (row.discount_type ?? null) as 'percent' | 'fixed_price' | null,
                discount_value: row.discount_value == null ? null : Number(row.discount_value),
                remaining_visits: row.remaining_visits,
                visits_total: row.visits_total ?? plan?.visit_count ?? null,
                valid_until: row.valid_until,
                purchased_at: row.purchased_at,
                created_at: row.created_at,
                status,
                is_active: status === 'active',
                plan_visit_count: plan?.visit_count ?? null,
            };
        });

        return { ok: true, data: { packages: includeAll ? packages : packages.filter((pkg) => pkg.is_active) } };
    } catch (lookupError) {
        return { ok: false, error: 'server', message: reportDatabaseError('MeVisitPackages', lookupError, fallback), status: 500 };
    }
}
