import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { loadPromotionsDebugData } from '@/lib/promotionsDebugService';
import type { DbClient } from '@/lib/supabaseTypes';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PromotionsDebugRouteResult =
  | { ok: true; data: Awaited<ReturnType<typeof loadPromotionsDebugData>> }
  | {
      ok: false;
      error: 'auth' | 'forbidden' | 'validation' | 'service_unavailable';
      message: string;
      status: number;
    };

function validateUuidParam(value: string | null, name: 'clientId' | 'branchId' | 'bizId') {
  if (!value) {
    return null;
  }

  if (!UUID_RE.test(value)) {
    return {
      ok: false as const,
      error: 'validation' as const,
      message: `Неверный формат ${name} (требуется UUID)`,
      status: 400,
    };
  }

  return null;
}

export async function runPromotionsDebugRoute(params: {
  authClient: Pick<DbClient, 'auth' | 'rpc'>;
  serviceClient: Parameters<typeof loadPromotionsDebugData>[0]['serviceClient'];
  requestUrl: string;
}): Promise<PromotionsDebugRouteResult> {
  const {
    data: { user },
    error: authError,
  } = await params.authClient.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      error: 'auth',
      message: 'Не авторизован',
      status: 401,
    };
  }

  // The platform check: a business-scoped 'super_admin' role row must not open every tenant's data.
  const { isSuperAdmin, error: superAdminError } = await checkCurrentUserIsSuperAdmin(params.authClient, user.id);

  if (superAdminError) {
    return {
      ok: false,
      error: 'service_unavailable',
      message: superAdminError.message,
      status: 503,
    };
  }

  if (!isSuperAdmin) {
    return {
      ok: false,
      error: 'forbidden',
      message: 'Доступ запрещен: только для суперадмина',
      status: 403,
    };
  }

  const { searchParams } = new URL(params.requestUrl);
  const clientId = searchParams.get('clientId');
  const branchId = searchParams.get('branchId');
  const bizId = searchParams.get('bizId');

  if (!clientId && !branchId && !bizId) {
    return {
      ok: false,
      error: 'validation',
      message: 'Требуется clientId, branchId или bizId',
      status: 400,
    };
  }

  const clientValidation = validateUuidParam(clientId, 'clientId');
  if (clientValidation) return clientValidation;
  const branchValidation = validateUuidParam(branchId, 'branchId');
  if (branchValidation) return branchValidation;
  const bizValidation = validateUuidParam(bizId, 'bizId');
  if (bizValidation) return bizValidation;

  return {
    ok: true,
    data: await loadPromotionsDebugData({
      serviceClient: params.serviceClient,
      clientId,
      branchId,
      bizId,
    }),
  };
}
