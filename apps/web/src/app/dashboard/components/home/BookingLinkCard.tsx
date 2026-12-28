'use client';

import { QRCodeSVG } from 'qrcode.react';
import { useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { QrPosterDialog } from '@/components/QrPosterDialog';
import { Button } from '@/components/ui/Button';
import { buttonStyles } from '@/components/ui/buttonStyles';

type Props = {
    /** The public booking link (lib/bookingLink.ts), built on the server from the site origin. */
    url: string;
    bizName: string | null;
    /** Steps 1–5 of the launch checklist are done: clients can book through the link now. */
    ready: boolean;
    /** Somebody can be booked already, with a launch step left. */
    bookable: boolean;
    /** Clients can book, but nobody has come yet: the card opens the home and says what is left to do. */
    first?: boolean;
    /** false: the place is not in the catalogue, this link is the only way to it. */
    inCatalog?: boolean;
};

type Status = 'copied' | 'copyFailed' | null;

const QR_SIZE = 192;
const QR_EXPORT_SIZE = 1024;

/** The QR code as a PNG file (an SVG one if the browser cannot draw it on a canvas). */
async function downloadQr(svg: SVGSVGElement, fileName: string) {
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
        canvas.width = QR_EXPORT_SIZE;
        canvas.height = QR_EXPORT_SIZE;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, QR_EXPORT_SIZE, QR_EXPORT_SIZE);
        context.drawImage(image, 0, 0, QR_EXPORT_SIZE, QR_EXPORT_SIZE);
        save(canvas.toDataURL('image/png'), `${fileName}.png`);
    } catch {
        save(svgUrl, `${fileName}.svg`);
    } finally {
        setTimeout(() => URL.revokeObjectURL(svgUrl), 1000);
    }
}

/**
 * «Ваша ссылка для клиентов» on the owner home (package 3): the public booking link to share in
 * Instagram or WhatsApp, copy, share (Web Share API, copy when the browser has none) and a QR code
 * drawn in the browser, downloadable as an image or as a ready poster. The app shows the same card
 * (BookingLinkSection) and sends for the poster here.
 */
export function BookingLinkCard({ url, bizName, ready, bookable, first = false, inCatalog = true }: Props) {
    const { t } = useLanguage();
    const [status, setStatus] = useState<Status>(null);
    const [qrOpen, setQrOpen] = useState(false);
    const [posterOpen, setPosterOpen] = useState(false);
    const qrRef = useRef<HTMLDivElement>(null);
    const fileName = `kelchi-${url.split('/b/')[1]?.split('/')[0] ?? 'booking'}`;

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setStatus('copied');
        } catch {
            setStatus('copyFailed');
        }
    };

    const share = async () => {
        if (typeof navigator.share === 'function') {
            try {
                await navigator.share({
                    title: bizName ?? undefined,
                    text: t('dashboard.bookingLink.shareText', 'Запишитесь онлайн в {name}').replace('{name}', bizName ?? ''),
                    url,
                });
                return;
            } catch (error) {
                // The owner closed the share sheet: nothing to do.
                if (error instanceof Error && error.name === 'AbortError') return;
            }
        }
        await copy();
    };

    const download = () => {
        const svg = qrRef.current?.querySelector('svg');
        if (svg) void downloadQr(svg, `${fileName}-qr`);
    };

    return (
        <section
            aria-labelledby="booking-link-title"
            data-testid="booking-link-card"
            className={first
                ? 'rounded-[var(--radius-card)] border border-[var(--status-success-border)] bg-[var(--status-success-soft)] p-4 sm:p-5'
                : 'rounded-[26px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-4 shadow-sm'}
        >
            <h2 id="booking-link-title" className="type-section-title [color:var(--text-primary)]">
                {first ? t('dashboard.bookingLink.first.title') : t('dashboard.bookingLink.title', 'Ваша ссылка для клиентов')}
            </h2>
            <p className="type-body mt-1 [color:var(--text-secondary)]" data-testid="booking-link-hint">
                {first
                    ? t('dashboard.bookingLink.first.text')
                    : ready
                    ? t('dashboard.bookingLink.description', 'Отправьте её в Instagram или WhatsApp или повесьте QR-код на видном месте — клиенты запишутся сами.')
                    : t(bookable ? 'dashboard.bookingLink.notReady' : 'dashboard.bookingLink.notBookable')}
            </p>
            {inCatalog ? null : <p className="type-caption mt-1 [color:var(--text-secondary)]" data-testid="booking-link-only">{t('dashboard.bookingLink.linkOnly')}</p>}

            <p className="type-body mt-3 select-all break-all rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-3 py-2 font-medium [color:var(--text-primary)]" data-testid="booking-link-url">
                {url}
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="primary" onClick={() => void copy()}>
                    {t('dashboard.bookingLink.copy', 'Скопировать')}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void share()}>
                    {t('dashboard.bookingLink.share', 'Поделиться')}
                </Button>
                <Button type="button" size="sm" variant="outline" aria-expanded={qrOpen} onClick={() => setQrOpen((open) => !open)}>
                    {qrOpen ? t('dashboard.bookingLink.qrHide', 'Скрыть QR-код') : t('dashboard.bookingLink.qr', 'QR-код')}
                </Button>
                {/* What the clients will see: the first thing an owner wants to check. */}
                {first ? (
                    <a href={url} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: 'outline', size: 'sm' })}>
                        {t('dashboard.bookingLink.open')}
                    </a>
                ) : null}
            </div>

            <p role="status" aria-live="polite" className="type-caption mt-2 min-h-[1.25rem] [color:var(--text-secondary)]">
                {status === 'copied' ? t('dashboard.bookingLink.copied', 'Ссылка скопирована') : null}
                {status === 'copyFailed' ? t('dashboard.bookingLink.copyFailed', 'Не удалось скопировать. Выделите ссылку и скопируйте её вручную.') : null}
            </p>

            {qrOpen ? (
                <div className="mt-2 flex flex-col items-start gap-3 sm:flex-row sm:items-end" data-testid="booking-link-qr">
                    <div ref={qrRef} className="rounded-2xl bg-white p-3">
                        <QRCodeSVG
                            value={url}
                            size={QR_SIZE}
                            level="M"
                            marginSize={1}
                            role="img"
                            aria-label={t('dashboard.bookingLink.qrAlt', 'QR-код ссылки для записи')}
                        />
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setPosterOpen(true)}>
                            {t('dashboard.bookingLink.poster')}
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={download}>
                            {t('dashboard.bookingLink.qrDownload', 'Скачать QR-код')}
                        </Button>
                    </div>
                </div>
            ) : null}
            {posterOpen ? (
                <QrPosterDialog url={url} place={bizName} fileName={`${fileName}-poster`} onClose={() => setPosterOpen(false)} />
            ) : null}
        </section>
    );
}
