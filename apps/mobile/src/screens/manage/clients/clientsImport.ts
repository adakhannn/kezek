import { parseClientBytes, CLIENT_IMPORT_MAX_BYTES, type ClientImportFile, type ClientImportResult, type ClientImportRow } from '@shared-client/clientImport';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';

import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';

/*
 * «Загрузить из файла» (audit P14), as on the website: the phone reads the CSV, the server counts what is new, the
 * owner confirms. Names and phones never go into a URL, a route param or a log.
 */

export type PickedClientFile = { name: string; parsed: ClientImportFile };

/** The owner's file, or null when the picker was closed. Any type: Android names CSV in several ways. */
export async function pickClientFile(): Promise<PickedClientFile | null> {
    const picked = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
    const asset = picked.canceled ? undefined : picked.assets[0];
    if (!asset) return null;
    const file = new File(asset.uri);
    try {
        if ((asset.size ?? 0) > CLIENT_IMPORT_MAX_BYTES) return { name: asset.name, parsed: { ok: false, error: 'tooBig' } };
        return { name: asset.name, parsed: parseClientBytes(await file.bytes()) };
    } finally {
        // The picker's copy holds the clients' phones: it does not stay in the app's cache.
        try { file.delete(); } catch { /* the system clears the cache itself */ }
    }
}

const count = (value: unknown) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};

/** `apply` false counts and writes nothing, true adds the new ones. */
export async function importClients(args: { bizId: string; rows: ClientImportRow[]; apply: boolean }): Promise<ClientImportResult> {
    const raw = await apiRequest<Record<string, unknown>>('/api/dashboard/clients/import', {
        method: 'POST',
        body: JSON.stringify(args),
        headers: { 'Content-Type': 'application/json' },
    });
    return {
        total: count(raw?.total), added: count(raw?.added), existing: count(raw?.existing),
        duplicates: count(raw?.duplicates), invalid: count(raw?.invalid), team: count(raw?.team),
    };
}

export type ClientImportFailure = 'limit' | 'forbidden' | 'network';
export function clientImportFailure(error: unknown): ClientImportFailure {
    const details = (error as { details?: { code?: unknown } } | null)?.details;
    if (details?.code === 'CLIENT_IMPORT_LIMIT') return 'limit';
    return getApiErrorStatus(error) === 403 ? 'forbidden' : 'network';
}
