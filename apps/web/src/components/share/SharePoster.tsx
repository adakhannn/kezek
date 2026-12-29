'use client';

import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';

import { drawPoster, SHEET, type PosterKind, type PosterWords } from './posterDrawing';
import { sheetPdf } from './posterPdf';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { logError } from '@/lib/log';
import type { ShareTarget } from '@/lib/shareTargets';

/** The sheet as a picture, and the same picture as a file to print: what the owner looks at is what they print. */
async function makePoster(kind: PosterKind, words: PosterWords, code: SVGSVGElement): Promise<{ picture: Blob; pdf: Blob }> {
    const family = getComputedStyle(document.body).fontFamily;
    await Promise.all([500, 600, 700].map((weight) => document.fonts.load(`${weight} 40px ${family}`)));
    const canvas = document.createElement('canvas');
    canvas.width = SHEET.width;
    canvas.height = SHEET.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    drawPoster(context, family, kind, words, {
        dots: Number(code.getAttribute('viewBox')?.split(' ')[2]),
        path: code.lastElementChild?.getAttribute('d') ?? '',
    });
    const picture = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The poster is empty'))), 'image/jpeg', 0.92);
    });
    // An iPhone keeps the memory of a canvas for long: a few posters in a row would use up all of it.
    canvas.width = 0;
    canvas.height = 0;
    return { picture, pdf: new Blob([sheetPdf(new Uint8Array(await picture.arrayBuffer()), SHEET)], { type: 'application/pdf' }) };
}

/** The name of the file in the downloads and in a messenger, without the signs that Windows refuses. */
const fileName = (title: string, kind: PosterKind, name: string) =>
    `${title} ${kind === 'large' ? 'A4' : 'A6'} ${name}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().concat('.pdf');

type Poster = { picture: string; pdf: string; file: File; canSend: boolean };

/** The poster of one link, with a new key for another one: each opens on the size it is mostly printed in. */
export function SharePoster({ target }: { target: ShareTarget }) {
    const { t } = useLanguage();
    const codeRef = useRef<SVGSVGElement>(null);
    const [kind, setKind] = useState<PosterKind>(target.kind === 'master' ? 'small' : 'large');
    const [poster, setPoster] = useState<Poster | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const title = t('share.poster');

    useEffect(() => {
        let closed = false;
        let made: Poster | null = null;
        makePoster(kind, target.words, codeRef.current!)
            .then(({ picture, pdf }) => {
                if (closed) return;
                const file = new File([pdf], fileName(title, kind, target.words.name), { type: pdf.type });
                made = { picture: URL.createObjectURL(picture), pdf: URL.createObjectURL(pdf), file, canSend: navigator.canShare?.({ files: [file] }) === true };
                setPoster(made);
            })
            .catch((error) => {
                if (closed) return;
                logError('SharePoster', 'The poster was not drawn', error);
                setFailed(true);
            });
        return () => {
            closed = true;
            if (!made) return;
            URL.revokeObjectURL(made.picture);
            URL.revokeObjectURL(made.pdf);
        };
    }, [kind, target, title, attempt]);

    const again = (change: () => void) => {
        setPoster(null);
        setFailed(false);
        change();
    };
    // The sheet of the messengers was closed, or the file was not taken: it can still be downloaded.
    const send = (file: File) => navigator.share({ files: [file] }).catch(() => undefined);

    return (
        <Card padding="md" className="space-y-4">
            <SectionHeader title={title} description={t('share.poster.lead')} />
            <SegmentedControl
                ariaLabel={t('share.poster.kind')}
                options={[{ value: 'large', label: t('share.poster.large') }, { value: 'small', label: t('share.poster.small') }]}
                value={kind}
                onChange={(next) => again(() => setKind(next))}
            />
            <div hidden><QRCodeSVG ref={codeRef} value={target.url} level="M" /></div>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="mx-auto aspect-[210/297] w-full max-w-72 shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-raised)]" data-testid="share-poster">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in this browser */}
                    {poster ? <img src={poster.picture} alt={t('share.poster.alt').replace('{name}', () => target.words.name)} className="block h-full w-full" /> : null}
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                    <p className="text-[var(--text-primary)]">{t(`share.poster.${kind}.note`)}</p>
                    {failed ? (
                        <AlertBanner
                            variant="danger"
                            compact
                            message={t('share.poster.failed')}
                            action={<Button type="button" size="sm" variant="outline" onClick={() => again(() => setAttempt((value) => value + 1))}>{t('common.loadFailed.retry')}</Button>}
                        />
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            {poster
                                ? <a href={poster.pdf} download={poster.file.name} className={buttonStyles()}>{t('share.poster.download')}</a>
                                : <Button type="button" isLoading>{t('share.poster.download')}</Button>}
                            {poster?.canSend ? <Button type="button" variant="outline" onClick={() => void send(poster.file)}>{t('share.poster.send')}</Button> : null}
                        </div>
                    )}
                    <p className="type-caption text-[var(--text-secondary)]">{t('share.poster.print')}</p>
                </div>
            </div>
        </Card>
    );
}
