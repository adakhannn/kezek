'use client';

import { financeOffBlocked, type FinanceObligations, type SectionObligations, type SwitchableSection } from '@shared-client/sections';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { FinanceOffBlocked } from '@/app/_components/sections/FinanceOffBlocked';
import { SectionOffDetails } from '@/app/_components/sections/SectionOffDetails';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export type AdminSectionRow = { section: SwitchableSection; isOn: boolean; changed: string | null };

/**
 * The owner's «Настройки → Разделы» for support: what is off, who changed it and when (docs/BUSINESS_SECTIONS.md).
 * Switching off asks first with the owner's own text: «Акции» off stops the active promotions.
 */
export function BusinessSectionsEditor({ businessId, rows, obligations = null, finance = null }: {
    businessId: string; rows: AdminSectionRow[] | null; obligations?: SectionObligations | null; finance?: FinanceObligations | null;
}) {
    const { t } = useLanguage();
    const router = useRouter();
    const [saving, setSaving] = useState<SwitchableSection | null>(null);
    const [refreshing, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);
    const [blocked, setBlocked] = useState(false);
    const [closing, setClosing] = useState<SwitchableSection | null>(null);

    async function change(section: SwitchableSection, on: boolean) {
        setSaving(section);
        setError(null);
        try {
            const response = await fetch(`/admin/api/businesses/${businessId}/sections`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ section, on }),
            });
            const payload = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            if (response.ok && payload?.ok) startTransition(() => router.refresh());
            else {
                setError(payload?.message || t('admin.businessDetail.sections.error'));
                // The reasons of a refusal are read with the page.
                startTransition(() => router.refresh());
            }
        } catch {
            setError(t('admin.businessDetail.sections.error'));
        } finally {
            setSaving(null);
        }
    }

    return (
        <Card variant="elevated" padding="lg" className="space-y-4" data-testid="admin-business-sections">
            <div>
                <h2 className="type-section-title">{t('admin.businessDetail.sections.title')}</h2>
                <p className="type-caption mt-1 text-[var(--text-muted)]">{t('admin.businessDetail.sections.description')}</p>
            </div>
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {rows === null ? <AlertBanner variant="danger" message={t('admin.businessDetail.sections.loadError')} compact /> : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                    {rows.map((row) => (
                        <li key={row.section} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid={`admin-section-${row.section}`}>
                            <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium text-[var(--text-primary)]">{t(`sections.${row.section}`)}</span>
                                    <Badge variant={row.isOn ? 'success' : 'neutral'}>{row.isOn ? t('admin.businessDetail.sections.on') : t('admin.businessDetail.sections.off')}</Badge>
                                </div>
                                <p className="type-caption text-[var(--text-muted)]">{row.changed ?? t('admin.businessDetail.sections.never')}</p>
                            </div>
                            <Button type="button" size="sm" variant="outline" isLoading={saving === row.section} disabled={saving !== null || refreshing}
                                onClick={() => (!row.isOn ? void change(row.section, true)
                                    : row.section === 'finance' && financeOffBlocked(finance) ? setBlocked(true) : setClosing(row.section))}>
                                {row.isOn ? t('sections.turnOff') : t('sections.turnOn')}
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
            <FinanceOffBlocked open={blocked} finance={finance} onClose={() => setBlocked(false)} />
            <ConfirmDialog
                open={closing !== null}
                title={closing ? t('sections.off.title').replace('{name}', t(`sections.${closing}`)) : ''}
                message={closing ? (
                    <div className="type-body space-y-3 text-[var(--text-secondary)]"><SectionOffDetails section={closing} obligations={obligations} finance={finance} /></div>
                ) : undefined}
                confirmLabel={t('sections.turnOff')}
                cancelLabel={t('common.cancel')}
                onClose={() => setClosing(null)}
                onConfirm={() => {
                    if (!closing) return;
                    setClosing(null);
                    void change(closing, false);
                }}
            />
        </Card>
    );
}
