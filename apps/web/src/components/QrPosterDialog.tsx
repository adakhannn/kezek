'use client';

import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { logError } from '@/lib/log';

const TEMPLATE = '/qr-template.png';
/** The white square of the template (docs/brand/qr-poster.html), in pixels of the picture. */
const SQUARE = { x: 502, y: 1250, size: 1044 };
/** A camera needs four empty dots around the code. */
const QUIET_ZONE = 4;

/** The poster as one picture of the template's own size: what is saved does not depend on the screen. */
async function drawPoster(code: SVGSVGElement): Promise<Blob> {
    const template = new Image();
    template.src = TEMPLATE;
    await template.decode();
    const canvas = document.createElement('canvas');
    canvas.width = template.naturalWidth;
    canvas.height = template.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(template, 0, 0);

    // Every dot takes a whole number of pixels: the edges stay sharp in print.
    const dots = Number(code.getAttribute('viewBox')?.split(' ')[2]);
    const dot = Math.floor(SQUARE.size / (dots + 2 * QUIET_ZONE));
    const inset = Math.round((SQUARE.size - dots * dot) / 2);
    context.translate(SQUARE.x + inset, SQUARE.y + inset);
    context.scale(dot, dot);
    context.fillStyle = '#000000';
    context.fill(new Path2D(code.lastElementChild?.getAttribute('d') ?? ''));

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The poster is empty'))), 'image/png');
    });
}

type Props = {
    /** The booking link the code leads to (lib/bookingLink.ts). */
    url: string;
    /** Whose poster it is: the business, and the branch when the link is for one. */
    place: string | null;
    /** Without the extension. */
    fileName: string;
    onClose: () => void;
};

/**
 * The poster with the QR code of a booking link, to print and put up at the entrance. The owner looks at the
 * very picture they save. Opened from «Ваша ссылка для клиентов» and from the list of branches.
 */
export function QrPosterDialog({ url, place, fileName, onClose }: Props) {
    const { t } = useLanguage();
    const codeRef = useRef<SVGSVGElement>(null);
    const [poster, setPoster] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let closed = false;
        let picture: string | null = null;
        drawPoster(codeRef.current!)
            .then((blob) => {
                if (closed) return;
                picture = URL.createObjectURL(blob);
                setPoster(picture);
            })
            .catch((error) => {
                if (closed) return;
                logError('QrPosterDialog', 'The poster was not drawn', error);
                setFailed(true);
            });
        return () => {
            closed = true;
            if (picture) URL.revokeObjectURL(picture);
        };
    }, [url, attempt]);

    const retry = () => {
        setFailed(false);
        setAttempt((value) => value + 1);
    };

    return (
        <Dialog
            open
            onClose={onClose}
            title={t('qr.title')}
            description={place ?? undefined}
            variant="sheet"
            size="sm"
            footer={poster ? (
                <a href={poster} download={`${fileName}.png`} className={buttonStyles({ size: 'lg', fullWidth: true })}>{t('qr.download')}</a>
            ) : (
                <Button size="lg" fullWidth isLoading={!failed} onClick={retry}>{t(failed ? 'qr.retry' : 'qr.download')}</Button>
            )}
        >
            <p className="type-body [color:var(--text-secondary)]">{t('qr.hint')}</p>
            <div hidden><QRCodeSVG ref={codeRef} value={url} level="M" /></div>
            {failed ? (
                <p role="alert" className="type-body mt-4 [color:var(--status-danger-text)]">{t('qr.failed')}</p>
            ) : (
                <div className="mx-auto mt-4 aspect-[2/3] w-full max-w-[15rem] overflow-hidden rounded-2xl bg-[var(--surface-raised)]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- drawn in this browser a moment ago: nothing to optimise */}
                    {poster ? <img src={poster} alt={t('qr.alt')} className="block h-full w-full" /> : null}
                </div>
            )}
        </Dialog>
    );
}
