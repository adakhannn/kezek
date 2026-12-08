'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { hasBusinessDashboardAccess } from '@/lib/authContext';
import { supabase } from '@/lib/supabaseClient';

type Access = { dashboard: boolean; staff: boolean; admin: boolean };

const ICON = 'h-5 w-5 shrink-0';

function Row({ href, icon, label, testId, accent }: { href: string; icon: ReactNode; label: string; testId: string; accent?: boolean }) {
    return (
        <li>
            <Link
                href={href}
                data-testid={testId}
                className="flex min-h-[52px] items-center gap-3 px-4 py-3 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
            >
                <span aria-hidden="true" className={accent ? 'text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'}>
                    {icon}
                </span>
                <span className="min-w-0 flex-1">{label}</span>
                <svg aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m9 5 7 7-7 7" />
                </svg>
            </Link>
        </li>
    );
}

/**
 * «Для бизнеса» at the end of the profile (client design §4.6, the app's CabinetWorkspacesBlock):
 * the account's other cabinets, then «Подключить бизнес» and «Присоединиться к команде».
 * Replaces the «У вас также есть доступ к…» banner.
 */
export function CabinetForBusiness() {
    const { t } = useLanguage();
    const [access, setAccess] = useState<Access>({ dashboard: false, staff: false, admin: false });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const { data: sessionRes } = await supabase.auth.getSession();
                if (!sessionRes.session?.user) return;
                const [{ data: isSuper }, { data: roleKeys }] = await Promise.all([
                    supabase.rpc('is_super_admin'),
                    supabase.rpc('my_role_keys'),
                ]);
                const roles = Array.isArray(roleKeys) ? (roleKeys as string[]) : [];
                if (cancelled) return;
                setAccess({
                    dashboard: hasBusinessDashboardAccess(!!isSuper, roles.some((r) => ['owner', 'admin', 'manager'].includes(r))),
                    staff: roles.includes('staff'),
                    admin: !!isSuper,
                });
            } catch {
                // The applications stay available; the cabinet links need the roles.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <section aria-labelledby="cabinet-for-business-title" data-testid="cabinet-for-business">
            <h2 id="cabinet-for-business-title" className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                {t('cabinet.forBusiness.title', 'Для бизнеса')}
            </h2>
            <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                {access.dashboard ? (
                    <Row
                        href="/dashboard"
                        accent
                        testId="cabinet-for-business-dashboard"
                        label={t('cabinet.forBusiness.dashboard', 'Кабинет бизнеса')}
                        icon={<svg className={ICON} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7h18v12H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>}
                    />
                ) : null}
                {access.staff ? (
                    <Row
                        href="/staff"
                        accent
                        testId="cabinet-for-business-staff"
                        label={t('cabinet.forBusiness.staff', 'Кабинет сотрудника')}
                        icon={<svg className={ICON} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 14a7 7 0 0 0-7 7h14a7 7 0 0 0-7-7Z" /></svg>}
                    />
                ) : null}
                {access.admin ? (
                    <Row
                        href="/admin"
                        accent
                        testId="cabinet-for-business-admin"
                        label={t('cabinet.forBusiness.admin', 'Админ-панель')}
                        icon={<svg className={ICON} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" /></svg>}
                    />
                ) : null}
                <Row
                    href="/business/apply"
                    testId="cabinet-for-business-connect"
                    label={t('cabinet.forBusiness.connect', 'Подключить бизнес')}
                    icon={<svg className={ICON} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 8v8M8 12h8M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>}
                />
                <Row
                    href="/business/role-apply"
                    testId="cabinet-for-business-join"
                    label={t('cabinet.forBusiness.join', 'Присоединиться к команде')}
                    icon={<svg className={ICON} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 0 0-5.36-1.86M17 20H7m10 0v-2c0-.66-.13-1.28-.36-1.86M7 20H2v-2a3 3 0 0 1 5.36-1.86M7 20v-2c0-.66.13-1.28.36-1.86m0 0a5 5 0 0 1 9.28 0M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></svg>}
                />
            </ul>
        </section>
    );
}
