'use client';

import { formatStaffName } from '@shared-client/i18n';
import { QRCodeSVG } from 'qrcode.react';
import { type ReactNode, useRef, useState } from 'react';

import { downloadQr, qrFileName } from './downloadQr';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { ShareTarget } from '@/lib/shareTargets';
import { useAwake } from '@/lib/useAwake';

/** The QR code of one link, as wide as the phone: the client points a camera at this screen and lands on the booking. */
export function QrDialog({ target, own = false, choice, onClose }: {
    target: ShareTarget; /** A master shows their own code. */ own?: boolean; /** Whose code it is, where there is something to choose from. */ choice?: ReactNode; onClose: () => void;
}) {
    const { t, locale } = useLanguage();
    const codeRef = useRef<SVGSVGElement>(null);
    useAwake();
    const names = [target.kind === 'branch' ? target.words.place : target.words.name, target.kind === 'branch' ? target.words.name : target.words.place]
        .filter((name) => name !== null).map((name) => formatStaffName(name, locale));
    return (
        <Dialog open onClose={onClose} title={t(own ? 'share.qr.own' : 'share.qr.title')} size="sm">
            <div className="flex flex-col items-center gap-4 text-center">
                {choice ? <div className="w-full text-left">{choice}</div> : null}
                <div className="w-full max-w-80 rounded-[var(--radius-card)] bg-white p-2">
                    <QRCodeSVG ref={codeRef} value={target.url} size={320} level="M" marginSize={1} className="h-auto w-full" role="img" aria-label={t('share.qr.alt').replace('{name}', () => names[0])} />
                </div>
                <div className="min-w-0 max-w-full">
                    <p className="type-section-title break-words text-[var(--text-primary)]">{names[0]}</p>
                    {names[1] ? <p className="break-words text-[var(--text-secondary)]">{names[1]}</p> : null}
                </div>
                <p className="text-[var(--text-primary)]">{t(own ? 'share.qr.hint.own' : target.kind === 'master' ? 'share.qr.hint.master' : 'share.qr.hint.place')}</p>
                <Button type="button" variant="outline" onClick={() => { if (codeRef.current) void downloadQr(codeRef.current, qrFileName(target)); }}>{t('share.qr.download')}</Button>
                <p className="type-caption max-w-full break-all text-[var(--text-muted)]" data-testid="qr-url">{target.url}</p>
            </div>
        </Dialog>
    );
}

/** «Показать QR» and the code itself, drawn in the browser: it opens at once, also without the internet. No target: it is still being read. */
export function ShowQr({ target, own }: { target: ShareTarget | null; own?: boolean }) {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button type="button" variant="outline" disabled={!target} onClick={() => setOpen(true)} data-testid="show-qr">{t('share.qr.show')}</Button>
            {open && target ? <QrDialog target={target} own={own} onClose={() => setOpen(false)} /> : null}
        </>
    );
}
