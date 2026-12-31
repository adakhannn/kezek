import { transliterate } from '@shared-client/i18n';

import type { ShareTarget } from '@/lib/shareTargets';

const PICTURE_SIZE = 1024;

/** The QR code as a PNG file (an SVG one if the browser cannot draw it on a canvas). */
export async function downloadQr(svg: SVGSVGElement, fileName: string) {
    const markup = new XMLSerializer().serializeToString(svg);
    const svgUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
    const save = (href: string, name: string) => {
        const link = document.createElement('a');
        link.href = href;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
    };
    try {
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
            image.onload = () => resolve();
            image.onerror = () => reject(new Error('QR image failed to load'));
            image.src = svgUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = PICTURE_SIZE;
        canvas.height = PICTURE_SIZE;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, PICTURE_SIZE, PICTURE_SIZE);
        context.drawImage(image, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
        save(canvas.toDataURL('image/png'), `${fileName}.png`);
    } catch {
        save(svgUrl, `${fileName}.svg`);
    } finally {
        setTimeout(() => URL.revokeObjectURL(svgUrl), 1000);
    }
}

/** «kelchi-salon-ak-aigul-qr»: with four masters in one folder it is seen whose code is whose. */
export function qrFileName({ kind, url, words }: ShareTarget): string {
    const slug = url.split('/b/')[1]?.split(/[/?]/)[0] ?? 'booking';
    const whose = kind === 'business' ? '' : transliterate((kind === 'branch' ? words.place : words.name) ?? '');
    return ['kelchi', slug, whose.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), 'qr'].filter(Boolean).join('-');
}
