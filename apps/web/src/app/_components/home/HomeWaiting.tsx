'use client';

import { clsx } from 'clsx';
import { Map as MapPicture } from 'lucide-react';

import { useLanguage } from '../i18n/LanguageProvider';

import { PlatesWaiting } from './HomeBoard';
import styles from './home.module.css';

/** The shape of the home page before anything is known about who opened it. Its words come late: with a booking they will be other ones. */
export function HomeWaiting() {
    const { t } = useLanguage();
    return (
        // The footer stays under the edge of the screen until the page is there.
        <div className="min-h-screen">
            <div data-facade className={styles.front} aria-hidden="true">
                <div className={clsx(styles.wrap, styles.hero)}>
                    <div className={clsx(styles.heroText, styles.late)}>
                        <p className={styles.title}>{t('home.title')}</p>
                        <p className={styles.lead}>{t('home.lead')}</p>
                        <div className={styles.find}>
                            <span className={styles.search} />
                            <span className={clsx(styles.map, 'text-transparent')}>
                                <MapPicture className="h-5 w-5" strokeWidth={1.8} />
                                <span>{t('home.map.short')}</span>
                            </span>
                        </div>
                        <div className={styles.chips}>
                            <span className={clsx(styles.chip, styles.chipWaiting)} />
                            <span className={clsx(styles.chip, styles.chipWaiting)} />
                        </div>
                    </div>
                </div>
            </div>
            <div className={styles.wrap}>
                <div className={styles.board}>
                    <div className={clsx(styles.day, styles.dayWaiting)} aria-hidden="true" />
                    <PlatesWaiting />
                </div>
            </div>
        </div>
    );
}
