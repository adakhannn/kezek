import { transliterate } from '@shared-client/i18n';

import { drawPicture, PICTURE, posterFont, readCode, type PosterWords } from './posterDrawing';

import type { ShareTarget } from '@/lib/shareTargets';

/** The code on the sign of Kelchi as a PNG file; the bare code as an SVG one if the browser cannot draw it. */
export async function downloadQr(svg: SVGSVGElement, fileName: string, words: PosterWords) {
    const save = (href: string, name: string) => {
        const link = document.createElement('a');
        link.href = href;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
    };
    try {
        const family = await posterFont();
        const canvas = document.createElement('canvas');
        canvas.width = PICTURE.width;
        canvas.height = PICTURE.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable');
        drawPicture(context, family, words, readCode(svg));
        save(canvas.toDataURL('image/png'), `${fileName}.png`);
    } catch {
        const bare = svg.cloneNode(true) as SVGSVGElement;
        const { dots } = readCode(svg);
        // Four empty dots around it: on the page they are the white square under the code.
        bare.setAttribute('viewBox', `-4 -4 ${dots + 8} ${dots + 8}`);
        const svgUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(bare)], { type: 'image/svg+xml;charset=utf-8' }));
        save(svgUrl, `${fileName}.svg`);
        setTimeout(() => URL.revokeObjectURL(svgUrl), 1000);
    }
}

/** «kelchi-salon-ak-aigul-qr»: with four masters in one folder it is seen whose code is whose. */
export function qrFileName({ kind, url, words }: ShareTarget): string {
    const slug = url.split('/b/')[1]?.split(/[/?]/)[0] ?? (kind === 'hall' ? 'zal' : 'booking');
    const whose = kind === 'business' ? '' : transliterate((kind === 'branch' ? words.place : words.name) ?? '');
    return ['kelchi', slug, whose.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), 'qr'].filter(Boolean).join('-');
}
