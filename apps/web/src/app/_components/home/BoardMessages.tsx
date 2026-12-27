'use client';

import type { ClientAudience } from '@shared-client/audience';
import { categoryName } from '@shared-client/categoryNames';
import type { SpecialtySlug } from '@shared-client/rankings';
import { use } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import { PhrasePlate } from './PhrasePlate';
import styles from './home.module.css';
import type { HomeKind } from './homeModel';

import { Button } from '@/components/ui/Button';

/** The list was not read: that is not an empty list, and the rest of the page works. */
export function FailedPlate({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
    const { t } = useLanguage();
    return (
        <li className={styles.message} role="alert" data-testid="home-failed">
            <h3>{t('home.failed.title')}</h3>
            <p>{t('home.failed.text')}</p>
            <div className={styles.actions}>
                <Button variant="outline" size="lg" onClick={onRetry} isLoading={busy}>{t('common.loadFailed.retry')}</Button>
            </div>
        </li>
    );
}

type NobodyPlateProps = {
    q: string;
    cat: string | null;
    specialty: SpecialtySlug | null;
    audience: ClientAudience | null;
    kinds: Promise<HomeKind[]>;
    /** Everything: without the words and the filters. */
    onShowAll: () => void;
    /** The same words without the filters. */
    onEverywhere: () => void;
};

/** Nobody fits. A phrase the catalogue cannot answer («стрижка завтра вечером») is offered to the booking chat first. */
export function NobodyPlate(props: NobodyPlateProps) {
    const message = <NobodyMessage {...props} />;
    // A new phrase is a new question to the chat.
    return props.q.includes(' ')
        ? <PhrasePlate key={props.q} q={props.q} onShowAll={props.onShowAll} otherwise={message} />
        : message;
}

function NobodyMessage({ q, cat, specialty, audience, kinds, onShowAll, onEverywhere }: NobodyPlateProps) {
    const { t, locale } = useLanguage();
    const known = use(kinds);
    const filters = [
        cat ? categoryName(cat, known.find((kind) => kind.slug === cat)?.name ?? cat, locale) : null,
        specialty ? t(`home.specialty.${specialty}` as 'home.specialty.hair') : null,
        audience ? t(`audience.option.${audience}`).toLowerCase() : null,
    ].filter(Boolean);
    // «Для мужчин здесь пока ничего нет» has named the side already.
    const onlySide = !q && audience !== null && filters.length === 1;
    const chosen = filters.length > 0 && !onlySide ? t('home.none.narrow').replace('{filters}', () => filters.join(', ')) : null;
    const text = chosen ?? (q ? t('home.none.queryHint') : null);
    return (
        <li className={styles.message} role="status" data-testid="home-nobody">
            <h3>{q ? t('home.none.query').replace('{q}', () => q) : t(onlySide ? `audience.empty.${audience}` : 'home.none.title')}</h3>
            {text ? <p>{text}</p> : null}
            {q || filters.length > 0 ? (
                <div className={styles.actions}>
                    {q && filters.length > 0 ? <Button size="lg" onClick={onEverywhere}>{t('home.none.everywhere')}</Button> : null}
                    <Button variant="outline" size="lg" onClick={onShowAll}>{t('home.none.showAll')}</Button>
                </div>
            ) : null}
        </li>
    );
}
