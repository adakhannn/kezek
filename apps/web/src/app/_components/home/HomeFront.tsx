'use client';

import type { ClientAudience } from '@shared-client/audience';
import { categoryName } from '@shared-client/categoryNames';
import type { SpecialtySlug } from '@shared-client/rankings';
import { clsx } from 'clsx';
import { Map as MapPicture, X } from 'lucide-react';
import { Suspense, use, useEffect, useRef, useState, type ReactNode } from 'react';

import { BrandSign } from '../BrandMark';
import { useLanguage } from '../i18n/LanguageProvider';

import { AudienceChip } from './AudienceMenu';
import { HomeSearchField } from './HomeSearchField';
import styles from './home.module.css';
import type { HomeKind } from './homeModel';

import Link from '@/components/ui/IntentLink';

/** The buttons of the kinds. One kind is no choice, so it is not offered. */
function Kinds({ kinds, chosen, onChoose }: { kinds: Promise<HomeKind[]>; chosen: string | null; onChoose: (slug: string | null) => void }) {
    const { locale } = useLanguage();
    const known = use(kinds);
    const pressed = useRef<HTMLButtonElement | null>(null);

    // A link can choose a kind that stands behind the edge of the row.
    useEffect(() => {
        const button = pressed.current;
        const row = button?.parentElement;
        if (button && row && button.offsetLeft + button.offsetWidth > row.scrollLeft + row.clientWidth) {
            row.scrollLeft = button.offsetLeft - 16;
        }
    }, [chosen]);

    if (known.length < 2 && !chosen) return null;
    return known.map(({ slug, name }) => (
        <button
            key={slug}
            ref={slug === chosen ? pressed : undefined}
            type="button"
            aria-pressed={slug === chosen}
            className={styles.chip}
            data-kind={slug}
            onClick={() => onChoose(slug === chosen ? null : slug)}
        >
            {categoryName(slug, name, locale)}
        </button>
    ));
}

type HomeFrontProps = {
    q: string;
    /** The chosen kind; the button answers before the list does. */
    kind: string | null;
    /** An old link chose a specialty: it can be seen and taken off. */
    specialty: SpecialtySlug | null;
    kinds: Promise<HomeKind[]>;
    audience: ClientAudience | null;
    audienceSaving: boolean;
    audienceFailed: boolean;
    /** The filters that go with a search pressed before the page works. */
    kept: Record<string, string>;
    /** The client's own booking or place in a queue; it hangs first, and the title offers another booking. */
    visit: ReactNode;
    onSearch: (query: string) => void;
    onKind: (slug: string | null) => void;
    onSpecialtyOff: () => void;
    onAudience: () => void;
};

/** The violet front of the home page (direction §5.1): the promise, the search with the map, and what to look for. */
export function HomeFront({ q, kind, specialty, kinds, audience, audienceSaving, audienceFailed, kept, visit, onSearch, onKind, onSpecialtyOff, onAudience }: HomeFrontProps) {
    const { t } = useLanguage();
    const [note, setNote] = useState('');

    return (
        <div data-facade className={styles.front} data-testid="home-front">
            <div className={clsx(styles.wrap, styles.hero, visit && styles.again)}>
                {visit ? <div className={styles.visitPlace}>{visit}</div> : null}
                <div className={styles.heroText}>
                    <h1 className={styles.title}>{t(visit ? 'home.titleAgain' : 'home.title')}</h1>
                    {visit ? null : <p className={styles.lead}>{t('home.lead')}</p>}
                    <div className={styles.find}>
                        <HomeSearchField q={q} kept={kept} onSearch={onSearch} onNote={setNote} />
                        <Link href="/map" aria-label={t('home.more.map')} className={clsx('kz-press', styles.map)}>
                            <MapPicture aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
                            <span aria-hidden="true">{t('home.map.short')}</span>
                        </Link>
                    </div>
                    <p className={styles.hint} role="status">{note}</p>
                    <div className={styles.chips} role="group" aria-label={t('home.kinds.label')} data-testid="home-chips">
                        {specialty ? (
                            <button type="button" data-on="true" className={styles.chip} onClick={onSpecialtyOff} data-testid="specialty-chip">
                                {t(`home.specialty.${specialty}` as 'home.specialty.hair')}
                                <X aria-hidden="true" strokeWidth={1.8} />
                                <span className="sr-only">{t('home.none.showAll')}</span>
                            </button>
                        ) : null}
                        <Suspense fallback={<><span className={clsx(styles.chip, styles.chipWaiting)} /><span className={clsx(styles.chip, styles.chipWaiting)} /></>}>
                            <Kinds kinds={kinds} chosen={kind} onChoose={onKind} />
                        </Suspense>
                        <AudienceChip audience={audience} disabled={audienceSaving} onOpen={onAudience} />
                    </div>
                    {audienceFailed ? <p role="alert" className={styles.hint}>{t('audience.saveError')}</p> : null}
                </div>
                {visit ? null : <div className={styles.hang} aria-hidden="true"><BrandSign /></div>}
            </div>
        </div>
    );
}
