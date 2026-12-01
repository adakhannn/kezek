import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { DATABASE_FAILURE_MESSAGES } from '@/lib/apiErrorHandler';
import { checkImageUpload, IMAGE_UPLOAD_MAX_BYTES } from '@/lib/imageUpload';
import { logDebug, logError, logWarn } from '@/lib/log';

/**
 * A staff photo in the public `avatars` bucket under staff-avatars/, written with the service client
 * after the staff context check. The server decides everything stored: the type from the file's bytes
 * (JPEG, PNG or WebP; never SVG), the pixel bounds, a random file name and the Content-Type. The
 * previous photo is removed only after the new URL is saved. Security package 3B.
 */

const BUCKET = 'avatars';
const FOLDER = 'staff-avatars/';

type StaffAvatarUploadInput = {
    admin: SupabaseClient;
    staffId: string;
    bizId: string;
    file: File | null;
};

type StaffAvatarUploadFailure = {
    ok: false;
    status: 400 | 500;
    error: 'validation' | 'internal';
    message: string;
    details?: unknown;
};

type StaffAvatarUploadSuccess = {
    ok: true;
    data: {
        url: string;
    };
};

type StaffAvatarUploadResult = StaffAvatarUploadFailure | StaffAvatarUploadSuccess;

const validation = (message: string): StaffAvatarUploadFailure => ({ ok: false, status: 400, error: 'validation', message });
const saveFailed = (): StaffAvatarUploadFailure => ({
    ok: false, status: 500, error: 'internal', message: DATABASE_FAILURE_MESSAGES.save,
});

/** The storage path of a staff photo inside the avatars bucket, or null for any other URL. */
export function staffAvatarPath(url: string | null | undefined): string | null {
    if (!url) return null;
    const marker = `/${BUCKET}/`;
    const at = url.lastIndexOf(marker);
    if (at < 0) return null;
    let path: string;
    try {
        path = decodeURIComponent(url.slice(at + marker.length).split('?')[0]);
    } catch {
        return null;
    }
    const name = path.slice(FOLDER.length);
    return path.startsWith(FOLDER) && name.length > 0 && !name.includes('/') && !path.includes('..') ? path : null;
}

export async function runStaffAvatarUpload({
    admin,
    staffId,
    bizId,
    file,
}: StaffAvatarUploadInput): Promise<StaffAvatarUploadResult> {
    if (!file || typeof file === 'string' || file.size === 0) {
        return validation('Файл не предоставлен');
    }

    // The declared size first, so an oversized upload is not read into memory.
    if (file.size > IMAGE_UPLOAD_MAX_BYTES) {
        return validation('Размер файла не должен превышать 5MB');
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const image = checkImageUpload(bytes);
    if (!image.ok) {
        switch (image.reason) {
            case 'missing': return validation('Файл не предоставлен');
            case 'too_large': return validation('Размер файла не должен превышать 5MB');
            case 'dimensions': return validation(serverCommonRu['server.common.imageTooManyPixels']);
            default: return validation(serverStaffRu['server.staff.avatarFileType']);
        }
    }

    const { data: currentStaff } = await admin
        .from('staff')
        .select('avatar_url')
        .eq('id', staffId)
        .eq('biz_id', bizId)
        .single();

    // A random, server-chosen name: nothing from the client's file name reaches the bucket.
    const filePath = `${FOLDER}${randomUUID()}.${image.extension}`;

    logDebug('StaffAvatarUploadService', 'Uploading file', {
        filePath,
        fileSize: bytes.length,
        fileType: image.type,
    });

    const { error: uploadError } = await admin.storage.from(BUCKET).upload(filePath, bytes, {
        cacheControl: '3600',
        upsert: false,
        contentType: image.type,
    });

    if (uploadError) {
        logError('StaffAvatarUploadService', 'Upload error', { staffId, bizId, error: uploadError });
        return saveFailed();
    }

    const {
        data: { publicUrl },
    } = admin.storage.from(BUCKET).getPublicUrl(filePath);

    const { error: updateError } = await admin
        .from('staff')
        .update({ avatar_url: publicUrl })
        .eq('id', staffId)
        .eq('biz_id', bizId);

    if (updateError) {
        logError('StaffAvatarUploadService', 'Update error', { staffId, bizId, error: updateError });
        // The new file is not referenced: remove it so the bucket keeps one photo per card.
        await removeFile(admin, filePath);
        return saveFailed();
    }

    const previous = staffAvatarPath(currentStaff?.avatar_url);
    if (previous && previous !== filePath) await removeFile(admin, previous);

    return {
        ok: true,
        data: {
            url: publicUrl,
        },
    };
}

async function removeFile(admin: SupabaseClient, path: string) {
    try {
        const { error } = await admin.storage.from(BUCKET).remove([path]);
        if (error) logWarn('StaffAvatarUploadService', 'Failed to delete avatar file', { path, error });
    } catch (error) {
        logWarn('StaffAvatarUploadService', 'Failed to delete avatar file', { path, error });
    }
}
