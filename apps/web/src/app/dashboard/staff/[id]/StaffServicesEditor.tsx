'use client';

import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { durationLabel } from '@/app/b/[slug]/flow/bookingFormat';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { saveServiceMaster } from '@/lib/serviceMasterClient';
import { supabase } from '@/lib/supabaseClient';

type Service = {
    id: string;
    name_ru: string;
    name_ky?: string;
    name_en?: string;
    duration_min: number;
    branch_id: string;
    active: boolean;
};

export default function StaffServicesEditor({
    staffId,
    staffBranchId,
}: {
    staffId: string;
    staffBranchId: string;
}) {
    const { t, locale } = useLanguage();
    const toast = useToast();
    const [services, setServices] = useState<Service[]>([]);
    const [allowed, setAllowed] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        let ignore = false;
        (async () => {
            setLoading(true);
            setErr(null);
            const { data: svc, error: e1 } = await supabase
                .from('services')
                .select('id,name_ru,name_ky,name_en,duration_min,branch_id,active')
                .eq('branch_id', staffBranchId)
                .eq('active', true)
                .order('name_ru');

            const { data: links, error: e2 } = await supabase
                .from('service_staff')
                .select('service_id')
                .eq('staff_id', staffId);

            if (ignore) return;
            if (e1) {
                setErr(e1.message);
                setServices([]);
                setAllowed(new Set());
                setLoading(false);
                return;
            }
            if (e2) {
                setErr(e2.message);
                setServices(svc ?? []);
                setAllowed(new Set());
                setLoading(false);
                return;
            }

            setServices(svc ?? []);
            setAllowed(new Set((links ?? []).map((r) => r.service_id as string)));
            setLoading(false);
        })();

        return () => {
            ignore = true;
        };
    }, [staffId, staffBranchId]);

    async function toggle(serviceId: string) {
        const enabled = !allowed.has(serviceId);
        const message = await saveServiceMaster(serviceId, staffId, enabled, t('audience.saveError', 'Не удалось сохранить выбор. Попробуйте ещё раз.'));
        if (message) {
            toast.showError(message);
            return;
        }
        setAllowed((prev) => {
            const next = new Set(prev);
            if (enabled) next.add(serviceId);
            else next.delete(serviceId);
            return next;
        });
    }

    const getServiceName = (service: Service): string => {
        if (locale === 'ky' && service.name_ky) return service.name_ky;
        if (locale === 'en' && service.name_en) return service.name_en;
        return service.name_ru;
    };

    if (loading) {
        return (
            <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
                <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                {t('staff.services.loading', 'Загрузка услуг...')}
            </div>
        );
    }
    if (err) {
        return (
            <AlertBanner
                variant="danger"
                title={t('staff.services.error', 'Ошибка')}
                message={err}
            />
        );
    }
    if (services.length === 0) {
        return (
            <div className="rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-4 py-3">
                <div className="flex items-start gap-2">
                    <svg className="mt-0.5 h-5 w-5 flex-shrink-0 text-[var(--status-warning-text)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <div>
                        <p className="text-sm font-medium text-[var(--status-warning-text)]">
                            {t('staff.services.empty.title', 'В этом филиале нет активных услуг')}
                        </p>
                        <p className="mt-1 text-xs text-[var(--status-warning-text)]">
                            {t('staff.services.empty.desc', 'Создайте услуги в разделе «Услуги», чтобы назначить их сотруднику')}
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <>
            <div className="space-y-3">
                <p className="text-sm text-[var(--text-secondary)]">
                    {t('staff.services.hint', 'Выберите услуги, которые выполняет этот сотрудник. От выбранных услуг зависит, какие услуги клиенты смогут выбрать при записи к этому сотруднику.')}
                </p>
                {allowed.size === 0 && (
                    <AlertBanner variant="warning" title={t('staff.services.none.title')} message={t('staff.services.none.hint')} />
                )}
                <div className="grid gap-2">
                    {services.map((s) => {
                        const isChecked = allowed.has(s.id);
                        return (
                            <label
                                key={s.id}
                                className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 transition-all ${
                                    isChecked
                                        ? 'border-[var(--border-default)] bg-[var(--surface-raised)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-raised)]'
                                }`}
                            >
                                <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggle(s.id)}
                                    className="h-4 w-4 rounded border-[var(--border-default)] text-[var(--accent-text)] focus:ring-[var(--focus-ring)]"
                                />
                                <div className="flex-1">
                                    <span className={`text-sm font-medium ${isChecked ? 'text-[var(--accent-text)]' : 'text-[var(--text-primary)]'}`}>
                                        {getServiceName(s)}
                                    </span>
                                    <span className="ml-2 text-xs text-[var(--text-muted)]">
                                        {durationLabel(s.duration_min, t)}
                                    </span>
                                </div>
                                {isChecked && (
                                    <svg className="h-5 w-5 text-[var(--accent-text)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                    </svg>
                                )}
                            </label>
                        );
                    })}
                </div>
                {allowed.size > 0 && (
                    <p className="border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--text-muted)]">
                        {t('staff.services.selected', 'Выбрано услуг:')}{' '}
                        <span className="font-semibold text-[var(--accent-text)]">{allowed.size}</span>{' '}
                        {t('staff.services.selectedOf', 'из')} {services.length}
                    </p>
                )}
            </div>
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </>
    );
}
