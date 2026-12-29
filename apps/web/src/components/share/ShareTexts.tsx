'use client';

import { SHARE_TEXTS, shareSayings, shareText, type ShareTextId, type ShareTextLocale } from '@shared-client/shareTexts';
import { useState } from 'react';

import { CopyButton } from './CopyButton';
import type { Copy } from './useCopy';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LANGUAGES } from '@/app/_components/i18n/LanguageSwitcher';
import { Card } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import type { ShareTarget } from '@/lib/shareTargets';

const TITLES = {
    answer: 'share.texts.answer',
    greeting: 'share.texts.greeting',
    profile: 'share.texts.profile',
    story: 'share.texts.story',
} as const satisfies Record<ShareTextId, string>;

/** Named and ordered as in the header of the site, without the language that clients are not written to in. */
const CLIENT_LANGUAGES = LANGUAGES.flatMap(({ code, name }) => (code === 'en' ? [] : [{ value: code, label: name }]));

const QUOTE = 'select-all whitespace-pre-line break-words rounded-[var(--radius-md)] bg-[var(--surface-raised)] px-3 py-2.5 text-[15px] text-[var(--text-primary)]';

/** Texts for the clients, in the language the clients speak: it starts with the one of the cabinet and is chosen apart from it. */
export function ShareTexts({ target, copy }: { target: ShareTarget; copy: Copy }) {
    const { t, locale } = useLanguage();
    const [chosen, setChosen] = useState<ShareTextLocale | null>(null);
    const language = chosen ?? (locale === 'ky' ? 'ky' : 'ru');
    const voice = target.kind === 'master' ? 'master' : 'business';
    return (
        <Card padding="md" className="space-y-5">
            <SectionHeader title={t('share.texts')} description={t('share.texts.lead')} />
            <SegmentedControl ariaLabel={t('share.texts.language')} options={CLIENT_LANGUAGES} value={language} onChange={setChosen} />
            {SHARE_TEXTS.map((id) => {
                const text = shareText(id, voice, language, target.url);
                return (
                    <div key={id} className="space-y-2" data-testid={`share-text-${id}`}>
                        <h3 className="type-label text-[var(--text-primary)]">{t(TITLES[id])}</h3>
                        {id === 'greeting' ? <p className="type-caption text-[var(--text-secondary)]">{t('share.texts.greeting.note')}</p> : null}
                        <p lang={language} className={QUOTE}>{text}</p>
                        <div className="flex flex-wrap items-center gap-2"><CopyButton copy={copy} text={text} about={t(TITLES[id])} /></div>
                    </div>
                );
            })}
            <div className="space-y-2">
                <h3 className="type-label text-[var(--text-primary)]">{t('share.say')}</h3>
                <ul lang={language} className="space-y-1 text-[15px] text-[var(--text-primary)]">
                    {shareSayings(language).map((saying) => <li key={saying}>«{saying}»</li>)}
                </ul>
            </div>
        </Card>
    );
}
