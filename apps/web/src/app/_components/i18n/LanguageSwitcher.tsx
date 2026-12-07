'use client';

import { clsx } from 'clsx';
import { useRouter } from 'next/navigation';

import {useLanguage} from './LanguageProvider';

const LABELS: Record<'ky' | 'ru' | 'en', string> = {
    ky: 'KG',
    ru: 'RU',
    en: 'EN',
};

const ACCESSIBLE_LABELS: Record<'ky' | 'ru' | 'en', string> = {
    ky: 'Кыргызча',
    ru: 'Русский',
    en: 'English',
};

export function LanguageSwitcher({ onLanguageChange }: { onLanguageChange?: () => void } = {}) {
    const {locale, setLocale, t} = useLanguage();
    const router = useRouter();

    const handleLanguageChange = (code: 'ky' | 'ru' | 'en') => {
        if (code === locale) {
            onLanguageChange?.();
            return;
        }

        setLocale(code);
        onLanguageChange?.();
        router.refresh();
    };

    return (
        <div
            role="group"
            aria-label={t('header.language', 'Язык')}
            className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-raised)] p-1 text-xs font-semibold text-[var(--text-secondary)]"
        >
            {(['ky', 'ru', 'en'] as const).map((code) => {
                const active = locale === code;
                return (
                    <button
                        key={code}
                        type="button"
                        onClick={() => handleLanguageChange(code)}
                        aria-label={ACCESSIBLE_LABELS[code]}
                        aria-pressed={active}
                        title={ACCESSIBLE_LABELS[code]}
                        className={clsx(
                            // 32 px chips; the transparent band keeps a 44 px target.
                            "kz-select relative inline-flex min-h-8 min-w-10 items-center justify-center rounded-full px-2.5 before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]",
                            active
                                ? 'bg-[var(--accent-fill)] text-[var(--accent-on-fill)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                        )}
                    >
                        {LABELS[code]}
                    </button>
                );
            })}
        </div>
    );
}
