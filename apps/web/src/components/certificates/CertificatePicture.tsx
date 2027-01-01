'use client';

import { certificateUrl, spellCertificateCode, type GiftCertificate } from '@shared-client/giftCertificates';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';

import { CERTIFICATE_PICTURE, drawCertificate, drawCertificateSheet, type CertificateWords } from './certificateDrawing';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { posterFont, readCode, SHEET } from '@/components/share/posterDrawing';
import { sheetPdf } from '@/components/share/posterPdf';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { formatMoney } from '@/lib/finance/financeFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { logError } from '@/lib/log';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';

type Shown = Pick<GiftCertificate, 'code' | 'amount' | 'recipientName' | 'giverName' | 'validUntil'>;
type Made = { url: string; file: File; canSend: boolean };

/** «01.01.2028», the same in every language, as on the picture. */
export const certificateDay = (day: string, locale: string) =>
    formatLocalizedDate(new Date(`${day.slice(0, 10)}T12:00:00Z`), locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }, 'en-GB');

function toBlob(size: { width: number; height: number }, type: string, draw: (context: CanvasRenderingContext2D) => void): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) return Promise.reject(new Error('Canvas is unavailable'));
    draw(context);
    return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
            // An iPhone keeps the memory of a canvas for long.
            canvas.width = 0;
            canvas.height = 0;
            if (blob) resolve(blob); else reject(new Error('The picture is empty'));
        }, type, 0.92);
    });
}

/** The certificate as the buyer sends it: the picture, the file, the sheet to print, the link. */
export function CertificatePicture({ certificate, business, print = false }: { certificate: Shown; business: string; /** The owner also prints it. */ print?: boolean }) {
    const { t, locale } = useLanguage();
    const codeRef = useRef<SVGSVGElement>(null);
    const [made, setMade] = useState<Made | null>(null);
    const [failed, setFailed] = useState(false);
    const [copied, setCopied] = useState(false);
    const { code, amount, recipientName, giverName, validUntil } = certificate;
    const url = certificateUrl(getPublicSiteOrigin(), code);
    const spoken = locale === 'ky' ? 'ky' : 'ru';
    const sum = formatMoney(amount, spoken, (_key, fallback) => fallback);
    const name = `kelchi-certificate-${code.slice(0, 4)}`;

    const words: CertificateWords = { business, sum, recipient: recipientName, giver: giverName, until: certificateDay(validUntil, 'ru'), code: spellCertificateCode(code) };
    const key = JSON.stringify(words);

    useEffect(() => {
        let closed = false;
        let address = '';
        const shown = JSON.parse(key) as CertificateWords;
        posterFont()
            .then((family) => toBlob(CERTIFICATE_PICTURE, 'image/png', (context) => drawCertificate(context, family, shown, readCode(codeRef.current!), spoken)))
            .then((blob) => {
                if (closed) return;
                const file = new File([blob], `${name}.png`, { type: blob.type });
                address = URL.createObjectURL(blob);
                setFailed(false);
                setMade({ url: address, file, canSend: navigator.canShare?.({ files: [file] }) === true });
            })
            .catch((error) => {
                if (closed) return;
                logError('CertificatePicture', 'The picture was not drawn', error);
                setFailed(true);
            });
        return () => {
            closed = true;
            if (address) URL.revokeObjectURL(address);
        };
    }, [key, name, spoken]);

    const send = (file: File) => navigator.share({ files: [file], text: url }).catch(() => undefined);
    const sheet = async () => {
        try {
            const family = await posterFont();
            const picture = await toBlob(SHEET, 'image/jpeg', (context) => drawCertificateSheet(context, family, words, readCode(codeRef.current!), spoken));
            const address = URL.createObjectURL(new Blob([sheetPdf(new Uint8Array(await picture.arrayBuffer()), SHEET)], { type: 'application/pdf' }));
            const link = document.createElement('a');
            link.href = address;
            link.download = `${name}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(address), 1000);
        } catch (error) {
            logError('CertificatePicture', 'The sheet was not drawn', error);
            setFailed(true);
        }
    };
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
        } catch {
            // No clipboard: the link stands below and can be chosen by hand.
        }
    };

    return (
        <div className="space-y-3">
            <div hidden><QRCodeSVG ref={codeRef} value={url} level="M" /></div>
            <div className="aspect-[1500/1050] w-full overflow-hidden rounded-[5.6%/8%] bg-[#6d35d0]" data-testid="certificate-picture">
                {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in this browser */}
                {made ? <img src={made.url} alt={t('certificates.picture.alt').replace('{amount}', () => sum)} className="block h-full w-full" /> : null}
            </div>
            {failed ? <AlertBanner variant="warning" compact message={t('certificates.picture.failed')} /> : null}
            <div className="flex flex-wrap gap-2">
                {made?.canSend ? <Button type="button" onClick={() => void send(made.file)}>{t('certificates.picture.send')}</Button> : null}
                {made ? <a href={made.url} download={made.file.name} className={buttonStyles({ variant: made.canSend ? 'outline' : 'primary' })}>{t('certificates.picture.download')}</a> : null}
                {print ? <Button type="button" variant="outline" disabled={!made} onClick={() => void sheet()}>{t('certificates.picture.print')}</Button> : null}
                <Button type="button" variant="outline" onClick={() => void copy()}>{t(copied ? 'certificates.copied' : 'certificates.copy')}</Button>
            </div>
            <p className="type-caption break-all text-[var(--text-muted)]" data-testid="certificate-url">{url}</p>
        </div>
    );
}
