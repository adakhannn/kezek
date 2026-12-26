'use client';

import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { useState } from 'react';

import { NewCardSetupFields, useNewCardSetup, type NewCard } from './NewCardSetup';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { focusFirstProblem } from '@/lib/focusFirstProblem';
import type { CardBranch, NewCardSetup } from '@/lib/newCardSetup';
import { pagesChanged } from '@/lib/pagesChanged';

/**
 * A master by name: a card without a Kelchi account (POST /api/staff/create), with the services and the hours clients can book at
 * once. An account that confirmed this phone gets the usual invitation; any other one is invited later from the card.
 */
export default function NewByName({ branches, onCreated }: { branches: CardBranch[]; onCreated: (card: NewCard) => void }) {
    const { t } = useLanguage();
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const setup = useNewCardSetup(branches);
    const [problems, setProblems] = useState<{ name?: boolean; phone?: boolean }>({});
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setError(null);
        setUpgrade(null);
        const fullName = name.trim();
        const found = { name: !fullName, phone: isPhoneIncomplete(phone) };
        setProblems(found);
        if (found.name || found.phone) {
            focusFirstProblem(event.currentTarget);
            return;
        }
        setSaving(true);
        try {
            const response = await fetch('/api/staff/create', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ full_name: fullName, phone: phone.trim() || null, is_active: true, ...setup.request }),
            });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; data?: { id: string } & NewCardSetup } | null;
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!json?.ok || !json.data) {
                setError(json?.message || t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'));
                return;
            }
            onCreated({
                id: json.data.id,
                title: t('staff.new.byName.created', 'Мастер «{name}» добавлен.').replace('{name}', () => fullName),
                setup: json.data,
                master: { name: fullName, phone: phone.trim() || null },
            });
            pagesChanged();
        } catch {
            setError(t('staff.new.errors.createFailed', 'Не удалось создать сотрудника'));
        } finally {
            setSaving(false);
        }
    }

    return (
        <form noValidate onSubmit={submit} className="space-y-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4" data-testid="staff-new-by-name">
            <Input
                label={t('staff.new.byName.name', 'Имя')}
                value={name}
                onChange={(event) => { setName(event.target.value); setProblems((current) => ({ ...current, name: false })); }}
                placeholder={t('staff.new.byName.namePlaceholder', 'Например: Айгуль')}
                maxLength={100}
                required
                error={problems.name ? t('staff.new.byName.nameRequired', 'Укажите имя мастера.') : undefined}
                name="full_name"
            />
            <PhoneField
                label={t('staff.new.byName.phone', 'Телефон (необязательно)')}
                autoComplete="off"
                value={phone}
                onChange={(value) => { setPhone(value); setProblems((current) => ({ ...current, phone: false })); }}
                error={problems.phone ? t('phoneField.invalid') : undefined}
                name="phone"
            />
            <NewCardSetupFields branches={branches} setup={setup} disabled={saving} />
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}
            <Button type="submit" disabled={saving} isLoading={saving}>{t('staff.new.byName.submit', 'Добавить мастера')}</Button>
        </form>
    );
}
