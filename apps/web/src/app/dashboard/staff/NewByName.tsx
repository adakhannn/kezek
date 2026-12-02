'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LaunchNextStepNotice } from '@/app/dashboard/components/LaunchNextStepNotice';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';

type Branch = { id: string; name: string };

/** Spaces, brackets and dashes are fine; the server stores E.164 (normalizeStaffPhone). */
export function staffPhoneLooksValid(value: string): boolean {
    const text = value.trim();
    if (!text) return true;
    if (!/^\+?[\d\s()-]+$/.test(text)) return false;
    let digits = text.replace(/\D/g, '');
    // A local Kyrgyz number (0555 123 456) is +996 555 123 456, as on the server.
    if (digits.length === 10 && digits.startsWith('0')) digits = `996${digits.slice(1)}`;
    return /^\+[1-9]\d{7,14}$/.test(`+${digits}`);
}

/**
 * «Добавить мастера по имени»: a card without a Kezek account (POST /api/staff/create). Name is
 * required, phone optional. An account that confirmed this phone gets the usual invitation; any
 * other account can be invited to the card later («Связать с аккаунтом» on the card).
 */
export default function NewByName({ branches }: { branches: Branch[] }) {
    const { t } = useLanguage();
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [created, setCreated] = useState<string | null>(null);
    const [saves, setSaves] = useState(0);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setError(null);
        setUpgrade(null);
        const fullName = name.trim();
        if (!fullName) {
            setError(t('staff.new.byName.nameRequired', 'Укажите имя мастера.'));
            return;
        }
        if (!staffPhoneLooksValid(phone)) {
            setError(t('staff.new.byName.phoneInvalid', 'Проверьте телефон, например: +996 555 123 456.'));
            return;
        }
        if (!branchId) {
            setError(t('staff.new.byName.noBranch', 'Сначала добавьте филиал: мастер работает в филиале.'));
            return;
        }
        setSaving(true);
        try {
            const response = await fetch('/api/staff/create', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ full_name: fullName, phone: phone.trim() || null, branch_id: branchId, is_active: true }),
            });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!json?.ok) {
                setError(json?.message || t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'));
                return;
            }
            setCreated(fullName);
            setSaves((count) => count + 1);
            setName('');
            setPhone('');
        } catch {
            setError(t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'));
        } finally {
            setSaving(false);
        }
    }

    const inputClass =
        'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:placeholder-gray-500';

    return (
        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900" data-testid="staff-new-by-name">
            <div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('staff.new.byName.title', 'Добавить мастера по имени')}</h2>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                    {t('staff.new.byName.hint', 'Для мастера без аккаунта в Kezek. Позже карточку можно связать с его аккаунтом через приглашение.')}
                </p>
            </div>
            {branches.length === 0 ? (
                <AlertBanner variant="warning" message={t('staff.new.byName.noBranch', 'Сначала добавьте филиал: мастер работает в филиале.')} />
            ) : null}
            {created ? (
                <div className="space-y-2">
                    <AlertBanner variant="success" message={t('staff.new.byName.created', 'Мастер «{name}» добавлен.').replace('{name}', created)} />
                    <LaunchNextStepNotice key={saves} show />
                </div>
            ) : null}
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}
            <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('staff.new.byName.name', 'Имя')}
                    <input
                        className={`${inputClass} mt-1`}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder={t('staff.new.byName.namePlaceholder', 'Например: Айгуль')}
                        maxLength={100}
                        required
                        name="full_name"
                    />
                </label>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('staff.new.byName.phone', 'Телефон (необязательно)')}
                    <input
                        className={`${inputClass} mt-1`}
                        value={phone}
                        onChange={(event) => setPhone(event.target.value)}
                        placeholder="+996 555 123 456"
                        inputMode="tel"
                        name="phone"
                    />
                </label>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('staff.new.branch.label', 'Филиал')}
                    <select className={`${inputClass} mt-1`} value={branchId} onChange={(event) => setBranchId(event.target.value)} name="branch_id">
                        {branches.map((branch) => (
                            <option key={branch.id} value={branch.id}>{branch.name}</option>
                        ))}
                    </select>
                </label>
            </div>
            <div className="flex justify-end">
                <button
                    type="submit"
                    disabled={saving || branches.length === 0}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                    {t('staff.new.byName.submit', 'Добавить мастера')}
                </button>
            </div>
        </form>
    );
}
