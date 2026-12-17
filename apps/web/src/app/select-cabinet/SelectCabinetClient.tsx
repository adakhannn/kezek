'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PREFERRED_CABINET_COOKIE_NAME, pathToPreferredCabinet } from '@/lib/authContext';

const COOKIE_MAX_AGE_YEAR = 365 * 24 * 60 * 60;

export type CabinetOption = {
    path: string;
    labelKey: 'selectCabinet.optionAdmin' | 'selectCabinet.optionDashboard' | 'selectCabinet.optionAdministrator' | 'selectCabinet.optionStaff' | 'selectCabinet.optionCabinet';
};

type Props = {
    options: CabinetOption[];
};

function setPreferredCabinetCookie(value: string) {
    if (typeof document === 'undefined') return;
    document.cookie = `${PREFERRED_CABINET_COOKIE_NAME}=${encodeURIComponent(value)}; path=/; max-age=${COOKIE_MAX_AGE_YEAR}; SameSite=Lax`;
}

export function SelectCabinetClient({ options }: Props) {
    const { t } = useLanguage();
    const router = useRouter();
    const [rememberChoice, setRememberChoice] = useState(true);
    const labels: Record<CabinetOption['labelKey'], string> = {
        'selectCabinet.optionAdmin': t('selectCabinet.optionAdmin', 'Админ-панель'),
        'selectCabinet.optionDashboard': t('selectCabinet.optionDashboard', 'Кабинет бизнеса'),
        'selectCabinet.optionAdministrator': t('selectCabinet.optionAdministrator', 'Кабинет администратора'),
        'selectCabinet.optionStaff': t('selectCabinet.optionStaff', 'Кабинет сотрудника'),
        'selectCabinet.optionCabinet': t('selectCabinet.optionCabinet', 'Мои записи'),
    };

    const handleSelect = (path: string) => {
        if (rememberChoice) {
            const preferred = pathToPreferredCabinet(path);
            if (preferred) setPreferredCabinetCookie(preferred);
        }
        router.push(path);
    };

    return (
        <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
            <div className="w-full max-w-[25rem]">
                <div className="mb-6 text-center">
                    <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em] text-[var(--text-primary)]">
                        {t('selectCabinet.title', 'Как вы хотите зайти?')}
                    </h1>
                    <p className="mt-2 text-sm text-[var(--text-secondary)]">
                        {t('selectCabinet.subtitle', 'У вас есть доступ к нескольким кабинетам.')}
                    </p>
                </div>

                <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                    {options.map(({ path, labelKey }) => (
                        <button
                            key={path}
                            type="button"
                            onClick={() => handleSelect(path)}
                            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                        >
                            <span>{labels[labelKey]}</span>
                            <svg aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m9 5 7 7-7 7" /></svg>
                        </button>
                    ))}
                </div>

                <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[var(--text-secondary)]">
                    <input
                        type="checkbox"
                        checked={rememberChoice}
                        onChange={(e) => setRememberChoice(e.target.checked)}
                        className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                    />
                    {t('selectCabinet.rememberChoice', 'Запомнить выбор и в следующий раз заходить сюда')}
                </label>
            </div>
        </div>
    );
}
