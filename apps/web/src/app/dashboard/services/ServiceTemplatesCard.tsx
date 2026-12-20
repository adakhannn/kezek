'use client';

import type { ServiceTemplate } from '@shared-client/serviceTemplates';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';

/**
 * «Типовые услуги» (audit P15б) on an empty services page: the owner ticks what the business offers and the
 * services are created through POST /api/services/create in every active branch, switched off. The price is a
 * starting point; clients see a service only after the owner checks it and switches it on.
 */
export function ServiceTemplatesCard({ templates, branchIds }: { templates: ServiceTemplate[]; branchIds: string[] }) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [picked, setPicked] = useState<Set<string>>(() => new Set(templates.map((item) => item.key)));
    const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy'; done: number } | { kind: 'failed'; message: string; done: number }>({ kind: 'idle' });
    if (templates.length === 0 || branchIds.length === 0) return null;

    const name = (item: ServiceTemplate) => (locale === 'ky' ? item.name_ky : locale === 'en' ? item.name_en : item.name_ru);
    const toggle = (key: string) => setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    async function add() {
        const chosen = templates.filter((item) => picked.has(item.key));
        let done = 0;
        setState({ kind: 'busy', done });
        for (const item of chosen) {
            try {
                const response = await fetch('/api/services/create', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        name_ru: item.name_ru, name_ky: item.name_ky, name_en: item.name_en,
                        duration_min: item.duration_min, price_from: item.price_from, price_to: item.price_to,
                        active: false, branch_ids: branchIds,
                    }),
                });
                const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
                if (!response.ok || !json?.ok) {
                    setState({ kind: 'failed', message: json?.message || t('services.templates.failed'), done });
                    router.refresh();
                    return;
                }
                done += 1;
                setState({ kind: 'busy', done });
            } catch {
                setState({ kind: 'failed', message: t('services.templates.failed'), done });
                router.refresh();
                return;
            }
        }
        router.refresh();
    }

    const busy = state.kind === 'busy';
    return (
        <section aria-labelledby="service-templates-title" data-testid="service-templates" className="rounded-2xl border border-[var(--border-subtle,#e5e7eb)] bg-[var(--surface-raised,#fff)] p-4 sm:p-6">
            <h2 id="service-templates-title" className="type-title [color:var(--text-primary)]">{t('services.templates.title')}</h2>
            <p className="type-body mt-1 [color:var(--text-secondary)]">{t('services.templates.text')}</p>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {templates.map((item) => (
                    <li key={item.key}>
                        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border-subtle,#e5e7eb)] px-3 py-2">
                            <input type="checkbox" className="mt-1" checked={picked.has(item.key)} disabled={busy} onChange={() => toggle(item.key)} />
                            <span>
                                <span className="type-body block [color:var(--text-primary)]">{name(item)}</span>
                                <span className="type-caption kz-tabular [color:var(--text-muted)]">
                                    {t('services.templates.meta')
                                        .replace('{minutes}', String(item.duration_min))
                                        .replace('{from}', String(item.price_from))
                                        .replace('{to}', String(item.price_to))}
                                </span>
                            </span>
                        </label>
                    </li>
                ))}
            </ul>
            {state.kind === 'failed' ? <p role="alert" className="type-caption mt-3 text-[var(--status-danger)]">{state.message}</p> : null}
            <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button type="button" onClick={() => void add()} disabled={busy || picked.size === 0} data-testid="service-templates-add">
                    {busy
                        ? t('services.templates.adding').replace('{done}', String(state.done)).replace('{total}', String(picked.size))
                        : t('services.templates.add').replace('{count}', String(picked.size))}
                </Button>
                <span className="type-caption [color:var(--text-muted)]">{t('services.templates.off')}</span>
            </div>
        </section>
    );
}
