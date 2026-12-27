'use client';

import { clsx } from 'clsx';
import { Suspense, use, useId } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';
import type { HomeFacts } from './homeModel';

const STEPS = ['time', 'name', 'come'] as const;

/** «Можно и без записи»: only while some place lets clients take a place in its queue themselves. */
function LiveQueue({ facts }: { facts: Promise<HomeFacts> }) {
    const { t } = useLanguage();
    const titleId = useId();
    if (!use(facts).queueExists) return null;
    return (
        <section aria-labelledby={titleId} className={styles.liveQueue} data-testid="home-live-queue">
            <h2 id={titleId}>{t('home.queue.title')}</h2>
            <p>{t('home.queue.text')}</p>
            <div className={styles.example}>
                <b>2</b>
                <span>{t('home.queue.example')}</span>
            </div>
            <p className={styles.exampleNote}>{t('home.queue.exampleNote')}</p>
        </section>
    );
}

/** Under the board (direction §5.1): how a booking goes, for who sees such a service for the first time. */
export function HowItWorks({ facts }: { facts: Promise<HomeFacts> }) {
    const { t } = useLanguage();
    const titleId = useId();
    return (
        <div className={clsx(styles.wrap, styles.after)}>
            <section aria-labelledby={titleId}>
                <h2 id={titleId}>{t('home.how.title')}</h2>
                <ol className={styles.steps}>
                    {STEPS.map((step, index) => (
                        <li key={step}>
                            <span className={styles.number} aria-hidden="true">{index + 1}</span>
                            <span>
                                <b>{t(`home.how.${step}.title`)}</b>
                                <span>{t(`home.how.${step}.text`)}</span>
                            </span>
                        </li>
                    ))}
                </ol>
            </section>
            <Suspense fallback={null}><LiveQueue facts={facts} /></Suspense>
        </div>
    );
}
