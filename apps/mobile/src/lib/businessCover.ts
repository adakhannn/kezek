import { ensureCurrentBusiness } from '../screens/manage/currentBusiness';
import { apiRequest } from './api';
import { checkLogoFile, uploadBusinessImage, type LogoCheck, type LogoFile } from './businessLogo';

/*
 * The salon cover (website: /dashboard/settings «Обложка салона», API: POST/DELETE
 * /api/dashboard/business-cover). JPEG, PNG or WebP, at most 5 MB, at least 640 × 360; stored as picked,
 * without cropping (clients show it 16:9 around the centre). Both calls act on the current business,
 * which is made the chosen one first.
 */

export const COVER_MIN_LONG_SIDE = 640;
export const COVER_MIN_SHORT_SIDE = 360;

export type CoverFile = LogoFile & { width?: number | null; height?: number | null };
export type CoverCheck = LogoCheck | 'tooSmall';

/** The server's checks before the upload; an unknown type, size or pixel size is left to the server. */
export function checkCoverFile(file: CoverFile): CoverCheck {
    const basic = checkLogoFile(file);
    if (basic !== 'ok') return basic;
    const { width, height } = file;
    if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
        && (Math.max(width, height) < COVER_MIN_LONG_SIDE || Math.min(width, height) < COVER_MIN_SHORT_SIDE)) {
        return 'tooSmall';
    }
    return 'ok';
}

export function uploadBusinessCover(bizId: string, file: LogoFile, onProgress?: (fraction: number) => void): Promise<string> {
    return uploadBusinessImage(bizId, { endpoint: '/api/dashboard/business-cover', field: 'cover_url', name: 'cover' }, file, onProgress);
}

export async function removeBusinessCover(bizId: string): Promise<void> {
    await ensureCurrentBusiness(bizId);
    await apiRequest<unknown>('/api/dashboard/business-cover', { method: 'DELETE' });
}
