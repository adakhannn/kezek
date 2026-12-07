/**
 * Browser-side preparation of a salon cover before the upload: a phone photo is often 4000+ px wide and
 * several megabytes, while a cover is shown at most about 1280 px wide. A large photo is scaled down to
 * COVER_MAX_SIDE on its long side and re-encoded (JPEG, or WebP when the original is WebP), with the
 * camera orientation applied. The aspect ratio is kept: covers are stored uncropped. Anything this cannot
 * do (no canvas, a decode error, a result that is not smaller) returns the original file, and the server
 * checks type, size and pixels either way.
 */

export const COVER_MAX_SIDE = 2560;
/** Below this size a photo within COVER_MAX_SIDE is uploaded as it is. */
export const COVER_REENCODE_ABOVE_BYTES = 1.5 * 1024 * 1024;
const QUALITY = 0.86;

type Bitmap = { width: number; height: number; close?: () => void };

export type CoverImageDeps = {
    decode?: (file: File) => Promise<Bitmap>;
    encode?: (bitmap: Bitmap, width: number, height: number, type: string) => Promise<Blob | null>;
};

function defaultDecode(file: File): Promise<Bitmap> {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
}

async function defaultEncode(bitmap: Bitmap, width: number, height: number, type: string): Promise<Blob | null> {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

/** The target size: the long side at most COVER_MAX_SIDE, the aspect ratio kept. */
export function coverTargetSize(width: number, height: number): { width: number; height: number } {
    const scale = Math.min(1, COVER_MAX_SIDE / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function prepareCoverFile(file: File, deps: CoverImageDeps = {}): Promise<File> {
    const decode = deps.decode ?? (typeof createImageBitmap === 'function' ? defaultDecode : null);
    const encode = deps.encode ?? (typeof document !== 'undefined' ? defaultEncode : null);
    if (!decode || !encode) return file;
    let bitmap: Bitmap | null = null;
    try {
        bitmap = await decode(file);
        const target = coverTargetSize(bitmap.width, bitmap.height);
        const shrinks = target.width < bitmap.width;
        if (!shrinks && file.size <= COVER_REENCODE_ABOVE_BYTES) return file;
        const type = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
        const blob = await encode(bitmap, target.width, target.height, type);
        // A browser that cannot write WebP answers with PNG: keep the original then.
        if (!blob || blob.size === 0 || blob.type !== type || blob.size >= file.size) return file;
        const name = file.name.replace(/\.[^.]*$/, '') + (type === 'image/webp' ? '.webp' : '.jpg');
        return new File([blob], name, { type });
    } catch {
        return file;
    } finally {
        bitmap?.close?.();
    }
}
