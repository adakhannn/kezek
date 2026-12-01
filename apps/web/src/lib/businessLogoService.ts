import { randomUUID } from 'node:crypto';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import {
    BUSINESS_LOGO_MAX_BYTES,
    businessLogoPath,
    isBusinessLogoType,
} from '@/lib/businessProfile';
import { checkImageUpload } from '@/lib/imageUpload';
import { logError, logWarn } from '@/lib/log';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * The salon photo or logo (package 3): one image in the public `avatars` bucket under
 * business-logos/{bizId}/, written with the service client after the owner check (storage writes from
 * clients are closed). The previous file of this business is removed after the new URL is saved.
 */

const BUCKET = 'avatars';

type Admin = Pick<DbClient, 'from' | 'storage'>;

type Failure = { ok: false; status: 400 | 404 | 500; error: string; message: string };
export type BusinessLogoResult = { ok: true; data: { logo_url: string | null } } | Failure;

const validation = (message: string): Failure => ({ ok: false, status: 400, error: 'validation', message });
const saveFailed = (): Failure => ({ ok: false, status: 500, error: 'internal', message: serverBusinessRu['server.business.logoSaveFailed'] });

async function currentLogo(admin: Admin, bizId: string): Promise<{ ok: true; url: string | null } | Failure> {
    const { data, error } = await admin.from('businesses').select('logo_url').eq('id', bizId).maybeSingle();
    if (error) {
        logError('BusinessLogo', 'Failed to read the current logo', { bizId, error });
        return saveFailed();
    }
    if (!data) return { ok: false, status: 404, error: 'not_found', message: serverBusinessRu['server.business.logoSaveFailed'] };
    return { ok: true, url: data.logo_url ?? null };
}

async function removeFile(admin: Admin, bizId: string, url: string | null) {
    const path = businessLogoPath(url, bizId);
    if (!path) return;
    const { error } = await admin.storage.from(BUCKET).remove([path]);
    if (error) logWarn('BusinessLogo', 'Failed to remove the previous logo file', { bizId, path, error });
}

export async function uploadBusinessLogo({ admin, bizId, file }: { admin: Admin; bizId: string; file: File | null }): Promise<BusinessLogoResult> {
    if (!file || typeof file === 'string' || file.size === 0) return validation(serverBusinessRu['server.business.logoFileMissing']);
    if (!isBusinessLogoType(file.type)) return validation(serverBusinessRu['server.business.logoFileType']);
    if (file.size > BUSINESS_LOGO_MAX_BYTES) return validation(serverBusinessRu['server.business.logoFileTooLarge']);

    const bytes = new Uint8Array(await file.arrayBuffer());
    // The real type from the bytes must be the declared one; the pixel size is bounded (package 3B).
    const image = checkImageUpload(bytes);
    if (!image.ok && image.reason === 'dimensions') return validation(serverCommonRu['server.common.imageTooManyPixels']);
    if (!image.ok || image.type !== file.type) return validation(serverBusinessRu['server.business.logoFileType']);

    const previous = await currentLogo(admin, bizId);
    if (!previous.ok) return previous;

    const path = `business-logos/${bizId}/${Date.now()}-${randomUUID().slice(0, 8)}.${image.extension}`;
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, bytes, {
        cacheControl: '3600',
        contentType: image.type,
        upsert: false,
    });
    if (uploadError) {
        logError('BusinessLogo', 'Upload failed', { bizId, error: uploadError });
        return saveFailed();
    }

    const { data: { publicUrl } } = admin.storage.from(BUCKET).getPublicUrl(path);
    const { error: updateError } = await admin.from('businesses').update({ logo_url: publicUrl }).eq('id', bizId);
    if (updateError) {
        logError('BusinessLogo', 'Failed to save the logo URL', { bizId, error: updateError });
        // The new file is not referenced: remove it so the bucket keeps one logo per business.
        await admin.storage.from(BUCKET).remove([path]);
        return saveFailed();
    }

    await removeFile(admin, bizId, previous.url);
    return { ok: true, data: { logo_url: publicUrl } };
}

export async function removeBusinessLogo({ admin, bizId }: { admin: Admin; bizId: string }): Promise<BusinessLogoResult> {
    const previous = await currentLogo(admin, bizId);
    if (!previous.ok) return previous;
    if (!previous.url) return { ok: true, data: { logo_url: null } };

    const { error } = await admin.from('businesses').update({ logo_url: null }).eq('id', bizId);
    if (error) {
        logError('BusinessLogo', 'Failed to clear the logo URL', { bizId, error });
        return saveFailed();
    }
    await removeFile(admin, bizId, previous.url);
    return { ok: true, data: { logo_url: null } };
}
