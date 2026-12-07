'use client';

import Link from 'next/link';
import type { MouseEventHandler } from 'react';

import { useLanguage } from './i18n/LanguageProvider';

import { buttonStyles } from '@/components/ui/buttonStyles';

/**
 * Клиентский компонент кнопки "Войти" с поддержкой переводов
 */
export function SignInButton({
    className,
    onClick,
}: {
    className?: string;
    onClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
    const { t } = useLanguage();

    return (
        <Link 
            href="/auth/sign-in" 
            onClick={onClick}
            className={className ?? buttonStyles({ variant: 'primary', size: 'md' })}
        >
            {t('header.signIn', 'Войти')}
        </Link>
    );
}

