'use client';

import { DEFAULT_PERCENT_MASTER } from '@core-domain/finance/defaults';
import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { isEmail } from '@shared-client/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { focusFirstProblem } from '@/lib/focusFirstProblem';
import { pagesChanged } from '@/lib/pagesChanged';

type Staff = {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    branch_id: string;
    is_active: boolean;
    percent_master: number;
    hourly_rate: number | null;
    /** «Принимает живую очередь»: passed only while the queue is on in the business. */
    walk_in_enabled?: boolean;
};

type Field = 'name' | 'email' | 'phone' | 'share' | 'rate';

/** What is typed for a share, as a number from 0 to 100; null: something else. */
function readShare(typed: string): number | null {
    const share = Number(typed.replace(',', '.'));
    return typed.trim() !== '' && share >= 0 && share <= 100 ? Math.round(share * 100) / 100 : null;
}

/**
 * The details of a card and what its master is paid. Hiding a card is «Уволить» and bringing it back is «Восстановить»: the form sends the state as it is.
 * `money: false`: the finance section is off, and the terms are kept as they were saved.
 */
export default function StaffForm({ initial, money = true }: { initial: Staff; money?: boolean }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [name, setName] = useState(initial.full_name);
    const [email, setEmail] = useState(initial.email ?? '');
    const [phone, setPhone] = useState(initial.phone ?? '');
    const [walkIn, setWalkIn] = useState(initial.walk_in_enabled);
    const [share, setShare] = useState(String(initial.percent_master));
    const [rate, setRate] = useState(initial.hourly_rate === null ? '' : String(initial.hourly_rate));
    const [problems, setProblems] = useState<ReadonlySet<Field>>(new Set());
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    const masterShare = readShare(share);
    const hourlyRate = rate.trim() === '' ? null : Number(rate.replace(',', '.'));
    const fixed = (field: Field) => setProblems((current) => new Set([...current].filter((one) => one !== field)));
    const problem = (field: Field, text: string) => problems.has(field) ? t(text) : undefined;

    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setError(null);
        setUpgrade(null);
        const found = new Set<Field>();
        if (!name.trim()) found.add('name');
        if (email.trim() && !isEmail(email.trim())) found.add('email');
        // A number saved long ago in another form does not stop the other fields.
        if (phone !== (initial.phone ?? '') && isPhoneIncomplete(phone)) found.add('phone');
        if (masterShare === null) found.add('share');
        if (hourlyRate !== null && !(hourlyRate > 0)) found.add('rate');
        setProblems(found);
        if (found.size > 0) {
            focusFirstProblem(event.currentTarget);
            return;
        }
        const percentMaster = masterShare ?? DEFAULT_PERCENT_MASTER;
        setSaving(true);
        try {
            const response = await fetch(`/api/staff/${encodeURIComponent(initial.id)}/update`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    full_name: name.trim(),
                    email: email.trim() || null,
                    phone: phone.trim() || null,
                    branch_id: initial.branch_id,
                    is_active: initial.is_active,
                    percent_master: percentMaster,
                    percent_salon: Math.round((100 - percentMaster) * 100) / 100,
                    hourly_rate: hourlyRate,
                    ...(walkIn === undefined ? {} : { walk_in_enabled: walkIn }),
                }),
            });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!response.ok || !json?.ok) {
                setError(json?.message ?? t('staff.form.saveFailed'));
                return;
            }
            router.push('/dashboard/staff');
            pagesChanged();
        } catch {
            setError(t('staff.form.saveFailed'));
        } finally {
            setSaving(false);
        }
    }

    return (
        <form noValidate onSubmit={submit} className="space-y-5">
            <Input
                label={t('staff.form.fullName.label')}
                value={name}
                onChange={(event) => { setName(event.target.value); fixed('name'); }}
                maxLength={100}
                required
                error={problem('name', 'staff.form.errors.nameRequired')}
                name="full_name"
            />
            <PhoneField
                label={t('staff.form.phone.label')}
                autoComplete="off"
                value={phone}
                onChange={(value) => { setPhone(value); fixed('phone'); }}
                error={problem('phone', 'phoneField.invalid')}
                name="phone"
            />
            <Input
                label={t('staff.form.email.label')}
                type="email"
                autoComplete="off"
                value={email}
                onChange={(event) => { setEmail(event.target.value); fixed('email'); }}
                error={problem('email', 'staff.form.errors.emailInvalid')}
                name="email"
            />
            {walkIn === undefined ? null : (
                <label className="flex min-h-11 cursor-pointer items-start gap-3">
                    <input type="checkbox" checked={walkIn} onChange={(event) => setWalkIn(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 rounded border-[var(--border-default)]" />
                    <span className="text-sm text-[var(--text-primary)]">
                        {t('staff.form.walkIn.label')}
                        <span className="type-caption block text-[var(--text-secondary)]">{t('staff.form.walkIn.hint')}</span>
                    </span>
                </label>
            )}
            {money ? (
                <details className="group rounded-[var(--radius-card)] border border-[var(--border-subtle)]">
                    <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                        <span className="min-w-0">
                            <span className="block text-sm font-medium text-[var(--text-primary)]">{t('staff.form.income.title')}</span>
                            <span className="type-caption block text-[var(--text-secondary)]">
                                {t('staff.form.income.now').replace('{percent}', String(initial.percent_master))}
                                {initial.hourly_rate === null ? '' : `, ${t('staff.form.hourly.now').replace('{rate}', String(initial.hourly_rate))}`}
                            </span>
                        </span>
                        <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <div className="space-y-5 border-t border-[var(--border-subtle)] p-4">
                        <Input
                            label={t('staff.form.income.master.label')}
                            inputMode="decimal"
                            value={share}
                            onChange={(event) => { setShare(event.target.value); fixed('share'); }}
                            helperText={masterShare === null ? undefined : t('staff.form.income.rest').replace('{percent}', String(Math.round((100 - masterShare) * 100) / 100))}
                            error={problem('share', 'staff.form.errors.percentMasterInvalid')}
                            name="percent_master"
                        />
                        <Input
                            label={t('staff.form.hourly.rate.label')}
                            inputMode="decimal"
                            value={rate}
                            onChange={(event) => { setRate(event.target.value); fixed('rate'); }}
                            helperText={t('staff.form.hourly.desc')}
                            error={problem('rate', 'staff.form.errors.hourlyRateInvalid')}
                            name="hourly_rate"
                        />
                    </div>
                </details>
            ) : null}
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}
            <Button type="submit" disabled={saving} isLoading={saving}>{t('staff.form.save.button')}</Button>
        </form>
    );
}
