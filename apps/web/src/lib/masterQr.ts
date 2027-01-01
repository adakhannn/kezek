import { logError } from '@/lib/log';
import { loadShare, type ShareTarget } from '@/lib/shareTargets';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * The booking link behind «Показать QR» of one master, for a caller whose right to this master is already checked. Null for a master nobody
 * can book yet: their code would lead to nothing, and «Ссылка и плакат» says what is missing. A reading that fails or hangs is null too:
 * the page it stands on is the whole day of a master.
 */
export async function readMasterQr(bizId: string, staffId: string): Promise<ShareTarget | null> {
    try {
        const share = await loadShare(getServiceClient({ timeoutMs: 5_000 }), bizId, { staffId });
        return share?.bookable ? share.targets[0] ?? null : null;
    } catch (error) {
        logError('MasterQr', 'The link of the master was not read', { bizId, staffId, error });
        return null;
    }
}

/** The same for the app: GET /api/staff/qr and GET /api/dashboard/staff/[id]. */
export async function masterQrForApp(bizId: string, staffId: string): Promise<{ url: string; name: string; place: string | null } | null> {
    const target = await readMasterQr(bizId, staffId);
    return target && { url: target.url, name: target.words.name, place: target.words.place };
}
