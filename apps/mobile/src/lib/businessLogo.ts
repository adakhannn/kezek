import { withLocaleHeader } from '../i18n/locale';
import { ensureCurrentBusiness } from '../screens/manage/currentBusiness';
import { apiRequest } from './api';
import { getMobileApiUrl } from './apiUrl';
import { supabase } from './supabase';

/*
 * The salon photo or logo (package 3), the website's settings block and its API:
 * POST /api/dashboard/business-logo takes multipart `file` (JPEG, PNG or WebP, at most 5 MB) and
 * answers `{ ok: true, data: { logo_url } }`; DELETE removes it. Both act on the current business,
 * which is made the chosen one first.
 */

export const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const LOGO_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export type LogoFile = { uri: string; mimeType?: string | null; fileSize?: number | null };
export type LogoCheck = 'ok' | 'wrongType' | 'tooLarge';

/** The server's checks before the upload (an unknown type or size is left to the server). */
export function checkLogoFile(file: LogoFile): LogoCheck {
    if (file.mimeType && !LOGO_TYPES[file.mimeType.toLowerCase()]) return 'wrongType';
    if (typeof file.fileSize === 'number' && file.fileSize > MAX_LOGO_BYTES) return 'tooLarge';
    return 'ok';
}

export class LogoUploadError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = 'LogoUploadError';
    }
}

/** Uploads with progress 0..1 (XMLHttpRequest: only it reports upload progress in React Native). */
export async function uploadBusinessLogo(bizId: string, file: LogoFile, onProgress?: (fraction: number) => void): Promise<string> {
    return uploadBusinessImage(bizId, { endpoint: '/api/dashboard/business-logo', field: 'logo_url', name: 'logo' }, file, onProgress);
}

/**
 * One image of the current business sent as multipart `file` to a dashboard route that answers
 * `{ ok: true, data: { [field]: url } }` (the logo; the cover in businessCover.ts).
 */
export async function uploadBusinessImage(
    bizId: string,
    target: { endpoint: string; field: string; name: string },
    file: LogoFile,
    onProgress?: (fraction: number) => void,
): Promise<string> {
    await ensureCurrentBusiness(bizId);
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const mimeType = file.mimeType && LOGO_TYPES[file.mimeType.toLowerCase()] ? file.mimeType.toLowerCase().replace('image/jpg', 'image/jpeg') : 'image/jpeg';
    const form = new FormData();
    // React Native's FormData takes a file as { uri, name, type }.
    form.append('file', { uri: file.uri, name: `${target.name}.${LOGO_TYPES[mimeType]}`, type: mimeType } as unknown as Blob);

    return new Promise<string>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${getMobileApiUrl()}${target.endpoint}`);
        const headers = withLocaleHeader({ Accept: 'application/json' });
        if (token) headers.Authorization = `Bearer ${token}`;
        for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
        xhr.timeout = 60_000;
        if (xhr.upload && onProgress) {
            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
            };
        }
        xhr.onload = () => {
            let body: { ok?: boolean; data?: Record<string, unknown>; message?: string; error?: string } | null = null;
            try {
                body = JSON.parse(xhr.responseText);
            } catch {
                body = null;
            }
            const value = body?.data?.[target.field];
            const url = typeof value === 'string' && value ? value : null;
            if (xhr.status >= 200 && xhr.status < 300 && body?.ok !== false && url) {
                onProgress?.(1);
                resolve(url);
                return;
            }
            reject(new LogoUploadError(body?.message || body?.error || `HTTP ${xhr.status}`, xhr.status));
        };
        xhr.onerror = () => reject(new LogoUploadError('network', 0));
        xhr.ontimeout = () => reject(new LogoUploadError('timeout', 0));
        xhr.send(form);
    });
}

export async function removeBusinessLogo(bizId: string): Promise<void> {
    await ensureCurrentBusiness(bizId);
    await apiRequest<unknown>('/api/dashboard/business-logo', { method: 'DELETE' });
}
