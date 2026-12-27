'use client';

import { clsx } from 'clsx';
import { Share2, UserRound } from 'lucide-react';
import { Suspense, use, useEffect, useState } from 'react';

import { BrandFace } from '../BrandMark';
import { BUSINESS_APPLY_HREF, BUSINESS_PAGE_HREF } from '../businessLinks';
import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';
import type { HomeFacts } from './homeModel';

import Link from '@/components/ui/IntentLink';

const RESULT_MS = 3_000;

/** «Позовите его»: the client sends the page for businesses to their own master, by the phone's share sheet or as a copied link. */
export function CallPlate() {
    const { t } = useLanguage();
    const [result, setResult] = useState<'copied' | 'failed' | null>(null);
    useEffect(() => {
        if (!result) return;
        const timer = window.setTimeout(() => setResult(null), RESULT_MS);
        return () => window.clearTimeout(timer);
    }, [result]);

    const send = async () => {
        const url = `${window.location.origin}${BUSINESS_PAGE_HREF}`;
        const text = t('home.call.message');
        if (typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches) {
            try {
                await navigator.share({ text, url });
                return;
            } catch (error) {
                // The sheet was closed on purpose.
                if (error instanceof DOMException && error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(`${text} ${url}`);
            setResult('copied');
        } catch {
            setResult('failed');
        }
    };

    return (
        <>
            <button type="button" onClick={() => void send()} className={clsx('kz-press', styles.plate, styles.call)} data-testid="call-plate">
                <span className={styles.picture}><UserRound aria-hidden="true" strokeWidth={1.7} /></span>
                <span className={styles.about}>
                    <span className={styles.kind}>{t('home.call.question')}</span>
                    <span className={styles.name}>{t('home.call.title')}</span>
                    <span className={styles.address}>{t('home.call.text')}</span>
                </span>
                <span className={clsx(styles.time, styles.timeQuiet)}>
                    {result ? <span>{t(`home.call.${result}`)}</span> : (
                        <>
                            <Share2 aria-hidden="true" strokeWidth={1.8} />
                            <span>{t('home.call.send')}</span>
                        </>
                    )}
                </span>
            </button>
            <span role="status" className="sr-only">{result ? t(`home.call.${result}`) : ''}</span>
        </>
    );
}

function FreeNow({ facts }: { facts: Promise<HomeFacts> }) {
    const { t } = useLanguage();
    return use(facts).free ? ` ${t('home.invite.free')}` : null;
}

/** The place for one more sign: the invitation for who takes clients. Not shown to those who have a workspace already. */
export function InviteSign({ facts }: { facts: Promise<HomeFacts> }) {
    const { t } = useLanguage();
    return (
        <div className={clsx(styles.sign, styles.invite)} data-testid="home-invite">
            <BrandFace className={styles.face} />
            <div>
                <h2>{t('home.invite.title')}</h2>
                <p>
                    {t('home.invite.text')}
                    <Suspense fallback={null}><FreeNow facts={facts} /></Suspense>
                </p>
            </div>
            <div className={styles.inviteActions}>
                <Link href={BUSINESS_APPLY_HREF} className={clsx('kz-press', styles.solid)}>{t('home.invite.connect')}</Link>
                <Link href={BUSINESS_PAGE_HREF} className={styles.plain}>{t('home.invite.more')}</Link>
            </div>
        </div>
    );
}
