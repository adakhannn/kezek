import { randomUUID } from 'node:crypto';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import {
    BUSINESS_COVER_BUCKET,
    BUSINESS_COVER_MAX_BYTES,
    BUSINESS_COVER_MIN_HEIGHT,
    BUSINESS_COVER_MIN_WIDTH,
    businessCoverPath,
    isBusinessLogoType,
} from '@/lib/businessProfile';
import { checkImageUpload } from '@/lib/imageUpload';
import { logError, logWarn } from '@/lib/log';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * The salon cover photo (20261221090000_business_cover): one image in the public `business-covers`
 * bucket under {bizId}/, written with the service client after the owner check (client sessions cannot
 * write the bucket). Stored as uploaded, without cropping: clients show it 16:9 with object-fit: cover.
 * The previous file of this business is removed after the new URL is saved.
 */

type Admin = Pick<DbClient, 'from' | 'storage'>;

type Failure = { ok: false; status: 400 | 404 | 500; error: string; message: string };
export type BusinessCoverResult = { ok: true; data: { cover_url: string | null } } | Failure;

const validation = (message: string): Failure => ({ ok: false, status: 400, error: 'validation', message });
const saveFailed = (): Failure => ({ ok: false, status: 500, error: 'internal', message: serverBusinessRu['server.business.coverSaveFailed'] });

async function currentCover(admin: Admin, bizId: string): Promise<{ ok: true; url: string | null } | Failure> {
    const { data, error } = await admin.from('businesses').select('cover_url').eq('id', bizId).maybeSingle();
    if (error) {
        logError('BusinessCover', 'Failed to read the current cover', { bizId, error });
        return saveFailed();
    }
    if (!data) return { ok: false, status: 404, error: 'not_found', message: serverBusinessRu['server.business.coverSaveFailed'] };
    return { ok: true, url: data.cover_url ?? null };
}

async function removeFile(admin: Admin, bizId: string, url: string | null) {
    const path = businessCoverPath(url, bizId);
    if (!path) return;
    const { error } = await admin.storage.from(BUSINESS_COVER_BUCKET).remove([path]);
    if (error) logWarn('BusinessCover', 'Failed to remove the previous cover file', { bizId, path, error });
}

export async function uploadBusinessCover({ admin, bizId, file }: { admin: Admin; bizId: string; file: File | null }): Promise<BusinessCoverResult> {
    if (!file || typeof file === 'string' || file.size === 0) return validation(serverBusinessRu['server.business.coverFileMissing']);
    if (!isBusinessLogoType(file.type)) return validation(serverBusinessRu['server.business.logoFileType']);
    if (file.size > BUSINESS_COVER_MAX_BYTES) return validation(serverBusinessRu['server.business.logoFileTooLarge']);

    const bytes = new Uint8Array(await file.arrayBuffer());
    // The real type from the bytes must be the declared one; the pixel size is bounded both ways.
    const image = checkImageUpload(bytes);
    if (!image.ok && image.reason === 'dimensions') return validation(serverCommonRu['server.common.imageTooManyPixels']);
    if (!image.ok || image.type !== file.type) return validation(serverBusinessRu['server.business.logoFileType']);
    const { width, height } = image.dimensions;
    // A portrait photo is accepted too (the cover is cropped around the centre); only its short sides count.
    if (Math.max(width, height) < BUSINESS_COVER_MIN_WIDTH || Math.min(width, height) < BUSINESS_COVER_MIN_HEIGHT) {
        return validation(serverBusinessRu['server.business.coverTooSmall']);
    }

    const previous = await currentCover(admin, bizId);
    if (!previous.ok) return previous;

    const path = `${bizId}/${Date.now()}-${randomUUID().slice(0, 8)}.${image.extension}`;
    const { error: uploadError } = await admin.storage.from(BUSINESS_COVER_BUCKET).upload(path, bytes, {
        // Every upload gets a new path, so the file never changes under its URL.
        cacheControl: '31536000',
        contentType: image.type,
        upsert: false,
    });
    if (uploadError) {
        logError('BusinessCover', 'Upload failed', { bizId, error: uploadError });
        return saveFailed();
    }

    const { data: { publicUrl } } = admin.storage.from(BUSINESS_COVER_BUCKET).getPublicUrl(path);
    const { error: updateError } = await admin.from('businesses').update({ cover_url: publicUrl }).eq('id', bizId);
    if (updateError) {
        logError('BusinessCover', 'Failed to save the cover URL', { bizId, error: updateError });
        // The new file is not referenced: remove it so the bucket keeps one cover per business.
        await admin.storage.from(BUSINESS_COVER_BUCKET).remove([path]);
        return saveFailed();
    }

    await removeFile(admin, bizId, previous.url);
    return { ok: true, data: { cover_url: publicUrl } };
}

export async function removeBusinessCover({ admin, bizId }: { admin: Admin; bizId: string }): Promise<BusinessCoverResult> {
    const previous = await currentCover(admin, bizId);
    if (!previous.ok) return previous;
    if (!previous.url) return { ok: true, data: { cover_url: null } };

    const { error } = await admin.from('businesses').update({ cover_url: null }).eq('id', bizId);
    if (error) {
        logError('BusinessCover', 'Failed to clear the cover URL', { bizId, error });
        return saveFailed();
    }
    await removeFile(admin, bizId, previous.url);
    return { ok: true, data: { cover_url: null } };
}
