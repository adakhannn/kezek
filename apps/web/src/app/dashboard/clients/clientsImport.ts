import { CLIENT_IMPORT_MAX_BYTES, parseClientBytes, type ClientImportFile } from '@shared-client/clientImport';

/** The chosen file, read in the browser; the size is checked before the bytes are loaded. */
export async function readClientFile(file: File): Promise<ClientImportFile> {
    if (file.size > CLIENT_IMPORT_MAX_BYTES) return { ok: false, error: 'tooBig' };
    return parseClientBytes(new Uint8Array(await file.arrayBuffer()));
}
