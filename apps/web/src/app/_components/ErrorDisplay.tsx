/**
 * Единый компонент для отображения ошибок авторизации и доступа
 * Используется на страницах /staff и /dashboard для консистентного UX
 */

'use client';

import Link from 'next/link';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

export type ErrorType = 
    | 'UNAUTHORIZED' 
    | 'NO_STAFF_RECORD' 
    | 'NO_BIZ_ACCESS' 
    | 'SERVICE_UNAVAILABLE'
    | 'GENERAL';

export interface ErrorDisplayProps {
    errorType: ErrorType;
    errorMessage?: string;
    context?: 'staff' | 'dashboard';
    diagnostics?: {
        checkedSuperAdmin?: boolean;
        checkedUserRoles?: boolean;
        checkedOwnerId?: boolean;
        userRolesFound?: number;
        eligibleRolesFound?: number;
        ownedBusinessesFound?: number;
        errorsCount?: number;
    };
}

export function ErrorDisplay({ 
    errorType, 
    errorMessage, 
    diagnostics 
}: ErrorDisplayProps) {
    const { t } = useLanguage();
    const isDev = process.env.NODE_ENV === 'development';

    // Определяем контекстные сообщения
    const getErrorConfig = () => {
        switch (errorType) {
            case 'UNAUTHORIZED':
                return {
                    title: t('error.unauthorized.title', 'Требуется авторизация'),
                    description: t('error.unauthorized.description', 'Для доступа к этой странице необходимо войти в систему.'),
                    icon: (
                        <svg aria-hidden="true" className="w-8 h-8 text-[var(--status-danger)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                        </svg>
                    ),
                    actions: [
                        { href: '/auth/sign-in', label: t('error.unauthorized.action.signIn', 'Войти в систему') },
                        { href: '/', label: t('error.unauthorized.action.home', 'На главную') },
                    ],
                };
            
            case 'NO_STAFF_RECORD':
                return {
                    title: t('error.noStaffRecord.title', 'Нет доступа к кабинету сотрудника'),
                    description: t('error.noStaffRecord.description', 'Ваша учётная запись не связана с активным сотрудником. Обратитесь к администратору для получения доступа.'),
                    icon: (
                        <svg aria-hidden="true" className="w-8 h-8 text-[var(--status-warning)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                    ),
                    actions: [
                        { href: '/cabinet', label: t('header.myBookings', 'Мои записи') },
                        { href: '/dashboard', label: t('header.businessCabinet', 'Кабинет бизнеса') },
                        { href: '/', label: t('error.noStaffRecord.action.home', 'На главную') },
                        { href: '/auth/sign-in', label: t('error.noStaffRecord.action.signIn', 'Войти под другой учётной записью') },
                    ],
                };
            
            case 'NO_BIZ_ACCESS':
                return {
                    title: t('error.noBizAccess.title', 'Нет доступа к кабинету управления'),
                    description: t('error.noBizAccess.description', 'Этот кабинет доступен владельцам и сотрудникам с правами управления бизнесом. Вы можете перейти к своим записям или войти под другой учётной записью.'),
                    icon: (
                        <svg aria-hidden="true" className="w-8 h-8 text-[var(--status-danger)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                    ),
                    actions: [
                        { href: '/cabinet', label: t('header.myBookings', 'Мои записи') },
                        { href: '/staff', label: t('header.staffCabinet', 'Кабинет сотрудника') },
                        { href: '/', label: t('error.noBizAccess.action.public', 'Перейти в каталог') },
                        { href: '/auth/sign-in', label: t('error.noBizAccess.action.signIn', 'Войти под другой учётной записью') },
                    ],
                };
            
            case 'SERVICE_UNAVAILABLE':
                return {
                    title: t('error.serviceUnavailable.title', 'Нет соединения с сервисом'),
                    description: t('error.serviceUnavailable.description', 'Проверьте интернет-соединение и попробуйте ещё раз. Ваша сессия и данные не изменены.'),
                    icon: (
                        <svg aria-hidden="true" className="w-8 h-8 text-[var(--status-warning)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.5 16.5h7m-9.5-3a9 9 0 0112 0M3.5 10a13 13 0 0117 0M12 20h.01" />
                        </svg>
                    ),
                    actions: [
                        { href: '/dashboard', label: t('error.serviceUnavailable.action.retry', 'Повторить') },
                        { href: '/', label: t('error.serviceUnavailable.action.home', 'В каталог') },
                    ],
                };

            default:
                return {
                    title: t('error.general.title', 'Произошла ошибка'),
                    description: errorMessage || t('error.general.description', 'Произошла неожиданная ошибка. Попробуйте обновить страницу или обратитесь в поддержку.'),
                    icon: (
                        <svg aria-hidden="true" className="w-8 h-8 text-[var(--status-danger)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    ),
                    actions: [
                        { href: '/', label: t('error.general.action.home', 'На главную') },
                        { href: '/auth/sign-in', label: t('error.general.action.signIn', 'Войти снова') },
                    ],
                };
        }
    };

    const config = getErrorConfig();

    return (
        <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
            <div className="w-full max-w-[36rem]">
                <div className="sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-8">
                    {/* Заголовок и иконка */}
                    <div className="flex items-start gap-4 mb-6">
                        <div className="flex-shrink-0">
                            {config.icon}
                        </div>
                        <div className="flex-1">
                            <h1 className="mb-2 text-[22px] font-semibold leading-7 text-[var(--text-primary)]">
                                {config.title}
                            </h1>
                            <p className="text-[15px] leading-6 text-[var(--text-secondary)]">
                                {config.description}
                            </p>
                        </div>
                    </div>

                    {/* Дополнительная информация для NO_BIZ_ACCESS */}
                    {errorType === 'NO_BIZ_ACCESS' && (
                        <div className="space-y-4 mb-6">
                            <div className="rounded-[var(--radius-control)] bg-[var(--status-warning-soft)] p-4">
                                <p className="mb-3 font-semibold text-[var(--text-primary)]">
                                    {t('error.noBizAccess.troubleshooting', 'Что делать:')}
                                </p>
                                <ol className="list-decimal list-inside space-y-2 text-sm text-[var(--text-primary)]">
                                    <li>
                                        {t('error.noBizAccess.troubleshooting.1', 'Убедитесь, что вы авторизованы под правильной учётной записью. Выйдите и войдите снова, если необходимо.')}
                                    </li>
                                    <li>
                                        {t('error.noBizAccess.troubleshooting.2', 'Обратитесь к владельцу бизнеса, если вам нужен доступ к управлению.')}
                                    </li>
                                </ol>
                            </div>
                        </div>
                    )}

                    {/* Дополнительная информация для NO_STAFF_RECORD */}
                    {errorType === 'NO_STAFF_RECORD' && (
                        <div className="rounded-[var(--radius-control)] bg-[var(--status-warning-soft)] p-4 mb-6">
                            <p className="mb-3 font-semibold text-[var(--text-primary)]">
                                {t('error.noStaffRecord.troubleshooting', 'Что делать:')}
                            </p>
                            <ol className="list-decimal list-inside space-y-2 text-sm text-[var(--text-primary)]">
                                <li>
                                    {t('error.noStaffRecord.troubleshooting.1', 'Убедитесь, что вы авторизованы под правильной учётной записью.')}
                                </li>
                                <li>
                                    {t('error.noStaffRecord.troubleshooting.2', 'Обратитесь к администратору вашего бизнеса для создания записи сотрудника.')}
                                </li>
                                <li>
                                    {t('error.noStaffRecord.troubleshooting.3', 'Убедитесь, что ваша учётная запись связана с активным сотрудником в системе.')}
                                </li>
                            </ol>
                        </div>
                    )}

                    {/* Диагностическая информация (только в dev режиме) */}
                    {isDev && diagnostics && errorType !== 'NO_BIZ_ACCESS' && (
                        <div className="mt-6 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4 text-xs text-[var(--text-primary)]">
                            <p className="font-semibold mb-2">
                                {t('error.diagnostics', 'Диагностическая информация (только для разработчиков)')}
                            </p>
                            <pre className="whitespace-pre-wrap break-all">
                                {JSON.stringify(diagnostics, null, 2)}
                            </pre>
                        </div>
                    )}

                    {/* Действия */}
                    <div className="flex flex-wrap gap-3 mt-6">
                        {config.actions.map((action, index) => (
                            <Link
                                key={index}
                                href={action.href}
                                className={index === 0 ? 'inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-4 text-sm font-semibold text-[var(--accent-on-fill)] hover:bg-[var(--accent-fill-pressed)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]' : 'inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-default)] px-4 text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]'}
                            >
                                {action.label}
                            </Link>
                        ))}
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-default)] px-4 text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                            {t('error.action.reload', 'Обновить страницу')}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

