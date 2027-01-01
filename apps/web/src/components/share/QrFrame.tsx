import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties, RefObject } from 'react';

import { BrandLogo } from '@/app/_components/BrandMark';

/** On the violet the nail, the strings and the word are white in both themes. */
const ON_VIOLET = { '--brand-line': '#ffffff', color: '#ffffff' } as CSSProperties;

/**
 * A QR code on the amber sign of Kelchi, in the colours of the posters (posterDrawing.ts): a code on a screen or in a picture is seen to be ours.
 * The code itself stays black on white with four empty dots around it, as cameras want it.
 */
export function QrFrame({ url, label, name, place, codeRef }: {
    url: string; /** What a screen reader says instead of the code. */ label: string; /** Whose code it is. */ name?: string | null; place?: string | null; codeRef?: RefObject<SVGSVGElement | null>;
}) {
    return (
        <div className="w-full max-w-80 rounded-3xl bg-[#6d35d0] p-3 pb-4 text-center" data-testid="qr-frame">
            <div className="rounded-[16px] bg-[#ffb547] p-3 text-[#3f1a8f]">
                {/* 11 % on each side are four dots or a little more: our links make codes of 29 to 37 dots. */}
                <div className="rounded-[10px] bg-white p-[11%]">
                    <QRCodeSVG ref={codeRef} value={url} size={320} level="M" className="block h-auto w-full" role="img" aria-label={label} />
                </div>
                {name ? <p className="mt-2.5 break-words text-lg font-bold leading-tight">{name}</p> : null}
                {place ? <p className="mt-0.5 break-words text-sm font-semibold">{place}</p> : null}
            </div>
            <div className="mt-3 flex justify-center" style={ON_VIOLET}><BrandLogo className="h-7" /></div>
        </div>
    );
}
