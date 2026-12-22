'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

export default function NotFound() {
    const { t } = useLanguage();

    return (
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
            <div className="bg-[var(--surface-card)] rounded-2xl shadow-sm border border-[var(--border-subtle)] overflow-hidden">
                <div className="p-12 text-center">
                    <div className="mx-auto flex items-center justify-center h-16 w-16 rounded-full bg-[var(--status-danger-soft)] mb-4">
                        <svg 
                            className="h-8 w-8 text-[var(--status-danger-text)]" 
                            fill="none" 
                            stroke="currentColor" 
                            viewBox="0 0 24 24"
                        >
                            <path 
                                strokeLinecap="round" 
                                strokeLinejoin="round" 
                                strokeWidth={2} 
                                d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" 
                            />
                        </svg>
                    </div>
                    <h1 className="text-2xl font-bold text-[var(--text-primary)] mb-2">
                        {t('staff.finance.notFound.title', 'Сотрудник не найден')}
                    </h1>
                    <p className="text-[var(--text-secondary)] mb-6 max-w-md mx-auto">
                        {t('staff.finance.notFound.description', 'Сотрудник с указанным ID не существует или не принадлежит вашему бизнесу.')}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-4 justify-center">
                        <Link
                            href="/dashboard/staff"
                            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[var(--on-ink)] bg-[var(--ink-fill)] hover:bg-[var(--ink-fill-pressed)] rounded-lg transition-colors"
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            {t('staff.finance.notFound.backToList', 'Вернуться к списку сотрудников')}
                        </Link>
                        <Link
                            href="/dashboard"
                            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[var(--text-secondary)] bg-[var(--surface-raised)] hover:bg-[var(--border-subtle)] rounded-lg transition-colors"
                        >
                            {t('staff.finance.notFound.backToDashboard', 'Вернуться в кабинет')}
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}

