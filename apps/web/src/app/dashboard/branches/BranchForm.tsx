'use client';

import { RANKING_CITIES, isRankingCity, type RankingCity } from '@shared-client/rankings';
import { DEFAULT_SIMPLE_HOURS, simpleHoursProblem, simpleWeek, type SimpleHours } from '@shared-client/weekHours';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import BranchMapPickerYandex from '@/components/admin/branches/BranchMapPickerYandex';
import { SimpleHoursFields } from '@/components/scheduling/SimpleHoursFields';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { PhoneField } from '@/components/ui/PhoneField';
import { Select } from '@/components/ui/Select';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { PublicContactFields } from '@/lib/businessContacts';
import { focusFirstProblem } from '@/lib/focusFirstProblem';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Initial = {
    id?: string;
    name: string;
    address: string | null;
    is_active: boolean;
    lat?: number | null;
    lon?: number | null;
    contact_phone?: string | null;
    contact_whatsapp?: string | null;
    contact_email?: string | null;
    website_url?: string | null;
    inherit_business_contacts?: boolean;
    /** City for the masters ranking (docs/RATINGS_V2.md §3); undefined on create = from the coordinates. */
    city?: RankingCity | null;
};

const CONTACTS: (keyof PublicContactFields)[] = ['contact_phone', 'contact_whatsapp', 'contact_email', 'website_url'];

type Problems = { name?: string; address?: string; email?: string; website?: string; hours?: 'time' | 'days' | null };

/**
 * A branch. A new one is asked what a client needs: the name, the address and the hours. The rest is folded or comes later,
 * and it is open to clients at once.
 */
export default function BranchForm({
                                       initial,
                                       businessContacts = {},
                                       apiBase,
                                       yandexMapsApiKey,
                                   }: {
    initial: Initial;
    businessContacts?: PublicContactFields;
    apiBase: string; // '/api/branches'
    yandexMapsApiKey?: string;
}) {
    const r = useRouter();
    const { t } = useLanguage();
    const bizId = useDashboardBizId();
    const creating = !initial.id;
    const [form, setForm] = useState<Initial>(initial);
    const [hours, setHours] = useState<SimpleHours>(DEFAULT_SIMPLE_HOURS);
    const [problems, setProblems] = useState<Problems>({});
    /** «Адреса нет»: offered when a new branch is saved without an address. */
    const [noAddress, setNoAddress] = useState<boolean | null>(null);
    /** The new branch whose hours were not saved with it. */
    const [withoutHours, setWithoutHours] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [lat, setLat] = useState<number | null>(initial.lat ?? null);
    const [lon, setLon] = useState<number | null>(initial.lon ?? null);
    const inheritsBusinessContacts = form.inherit_business_contacts !== false;

    function contactValue(field: keyof PublicContactFields): string {
        const branchValue = form[field];
        if (typeof branchValue === 'string' && branchValue) return branchValue;
        if (!inheritsBusinessContacts) return '';
        return businessContacts[field] ?? '';
    }

    function contactHelper(field: keyof PublicContactFields): string | undefined {
        if (!inheritsBusinessContacts || form[field]) return undefined;
        return businessContacts[field]
            ? t('branches.form.contacts.inheritedValue', 'Наследуется от бизнеса. Введите другое значение, чтобы переопределить.')
            : t('branches.form.contacts.missingBusinessValue', 'В контактах бизнеса это поле пока не заполнено.')
    }

    async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const element = e.currentTarget;
        const broken = (name: string) => (element.elements.namedItem(name) as HTMLInputElement | null)?.validity.valid === false;
        const found: Problems = {
            name: form.name.trim() ? undefined : t('branches.form.nameRequired'),
            address: creating && !noAddress && !form.address?.trim() ? t('branches.form.addressRequired') : undefined,
            email: broken('contact_email') ? t('branches.form.contacts.emailInvalid') : undefined,
            website: broken('website_url') ? t('branches.form.contacts.websiteInvalid') : undefined,
            hours: creating ? simpleHoursProblem(hours) : null,
        };
        setErr(null); setProblems(found);
        if (found.address) setNoAddress((shown) => shown ?? false);
        // A half-typed phone says what is wrong with it itself (PhoneField).
        if (Object.values(found).some(Boolean) || !element.checkValidity()) {
            focusFirstProblem(element);
            return;
        }
        setSaving(true);
        try {
            const url = form.id
                ? `${apiBase}/${encodeURIComponent(form.id)}/update`
                : `${apiBase}/create`;
            const res = await fetch(url, {
                method: 'POST',
                headers: {'content-type': 'application/json', ...bizHeaders(bizId)},
                body: JSON.stringify({
                    ...form,
                    lat,
                    lon,
                    ...(creating ? { schedule: simpleWeek(hours) } : {}),
                }),
            });
            const text = await res.text();
            let payload;
            try { payload = JSON.parse(text); } catch { payload = { ok: false, error: text || 'NON_JSON_RESPONSE' }; }

            if (!res.ok || !payload.ok) {
                setErr(payload.message ?? payload.error ?? `HTTP_${res.status}`);
                return;
            }
            if (creating && payload.data?.schedule_saved === false) {
                setWithoutHours(payload.data.id);
                pagesChanged();
                return;
            }
            r.push('/dashboard/branches');
            pagesChanged();
        } catch (e: unknown) {
            setErr(e instanceof Error ? e.message : String(e));
        } finally {
            setSaving(false);
        }
    }

    if (withoutHours) {
        return (
            <AlertBanner
                variant="warning"
                message={t('branches.form.hoursNotSaved')}
                action={<Link href={`/dashboard/branches/${withoutHours}#hours`} className={buttonStyles({ size: 'sm' })}>{t('scheduling.setHours')}</Link>}
            />
        );
    }

    return (
        <form noValidate onSubmit={onSubmit} className="space-y-6">
            <Input
                label={t('branches.form.name', 'Название')}
                value={form.name}
                onChange={(e) => { setForm(f => ({...f, name: e.target.value })); setProblems((p) => ({ ...p, name: undefined })); }}
                placeholder={t('branches.form.namePlaceholder')}
                error={problems.name}
                required
            />

            <div className="space-y-3">
                <Input
                    label={t('branches.form.address', 'Адрес')}
                    value={form.address ?? ''}
                    onChange={(e) => { setForm(f => ({...f, address: e.target.value || null })); setProblems((p) => ({ ...p, address: undefined })); }}
                    placeholder={t('branches.form.addressPlaceholder', 'Например: ул. Ленина, 205')}
                    helperText={t('branches.form.addressManualHint')}
                    error={problems.address}
                />
                {noAddress !== null ? (
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[var(--text-primary)]">
                        <input
                            type="checkbox"
                            checked={noAddress}
                            onChange={(e) => { setNoAddress(e.target.checked); setProblems((p) => ({ ...p, address: undefined })); }}
                            className="h-5 w-5 rounded border-[var(--border-default)]"
                        />
                        {t('branches.form.noAddress')}
                    </label>
                ) : null}
                <BranchMapPickerYandex
                    yandexMapsApiKey={yandexMapsApiKey}
                    lat={lat ?? undefined}
                    lon={lon ?? undefined}
                    onPick={(la, lo, addr) => {
                        setLat(la);
                        setLon(lo);
                        if (addr) {
                            setForm(f => ({ ...f, address: addr }));
                            setProblems((p) => ({ ...p, address: undefined }));
                        }
                    }}
                />
                {lat && lon ? <p className="type-caption text-[var(--text-secondary)]">{t('branches.form.mapMarked')}</p> : null}
            </div>

            {creating ? (
                <fieldset className="min-w-0 space-y-3">
                    <legend className="type-caption font-medium text-[var(--text-secondary)]">{t('branches.form.hours')}</legend>
                    <SimpleHoursFields value={hours} disabled={saving} problem={problems.hours}
                        change={(value) => { setHours(value); setProblems((p) => ({ ...p, hours: null })); }} />
                    <p className="type-caption text-[var(--text-muted)]">{t('branches.form.hoursHint')}</p>
                </fieldset>
            ) : (
                <Select
                    label={t('ratings.branch.city', 'Город')}
                    value={form.city ?? ''}
                    onChange={(e) => {
                        const value = e.target.value;
                        setForm((f) => ({ ...f, city: isRankingCity(value) ? value : null }));
                    }}
                    helperText={t('ratings.branch.cityHint', 'Нужен для рейтинга лучших мастеров по городам.')}
                    data-testid="branch-city"
                >
                    <option value="">{t('ratings.branch.cityNone', 'Не указан')}</option>
                    {RANKING_CITIES.map((city) => (
                        <option key={city} value={city}>{t(`ratings.city.${city}`, city)}</option>
                    ))}
                </Select>
            )}

            {/* Folded while the branch shows the contacts of the business, as almost every branch does. */}
            <details
                open={initial.inherit_business_contacts === false || CONTACTS.some((field) => Boolean(initial[field]))}
                className="group rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]"
            >
                <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                    <span>
                        <span className="block font-semibold text-[var(--text-primary)]">{t('branches.form.contacts.title', 'Контакты филиала')}</span>
                        <span className="type-caption block text-[var(--text-secondary)]">
                            {t(inheritsBusinessContacts && CONTACTS.some((field) => businessContacts[field]) ? 'branches.form.contacts.fromBusiness' : 'branches.form.contacts.description')}
                        </span>
                    </span>
                    <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                </summary>
                <div className="space-y-4 border-t border-[var(--border-subtle)] p-4">
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-emphasis)] p-3">
                        <input
                            type="checkbox"
                            checked={inheritsBusinessContacts}
                            onChange={(event) => setForm((current) => ({
                                ...current,
                                inherit_business_contacts: event.target.checked,
                            }))}
                            className="mt-0.5 h-5 w-5 rounded border-[var(--border-default)]"
                        />
                        <span>
                            <span className="block text-sm font-medium text-[var(--text-primary)]">
                                {t('branches.form.contacts.inherit', 'Использовать контакты бизнеса')}
                            </span>
                            <span className="block text-xs text-[var(--text-secondary)]">
                                {t('branches.form.contacts.inheritHint', 'Только для полей, которые не заполнены у филиала.')}
                            </span>
                        </span>
                    </label>
                    <div className="grid gap-4 md:grid-cols-2">
                        <PhoneField
                            label={t('branches.form.contacts.phone', 'Телефон филиала')}
                            autoComplete="off"
                            value={contactValue('contact_phone')}
                            onChange={(phone) => setForm((current) => ({ ...current, contact_phone: phone }))}
                            helperText={contactHelper('contact_phone')}
                        />
                        <PhoneField
                            label={t('branches.form.contacts.whatsapp', 'WhatsApp филиала')}
                            foreignHint={false}
                            autoComplete="off"
                            value={contactValue('contact_whatsapp')}
                            onChange={(phone) => setForm((current) => ({ ...current, contact_whatsapp: phone }))}
                            helperText={contactHelper('contact_whatsapp')}
                        />
                        <Input
                            label={t('branches.form.contacts.email', 'Email филиала')}
                            name="contact_email"
                            value={contactValue('contact_email')}
                            onChange={(event) => { setForm((current) => ({ ...current, contact_email: event.target.value })); setProblems((p) => ({ ...p, email: undefined })); }}
                            helperText={contactHelper('contact_email')}
                            error={problems.email}
                            type="email"
                        />
                        <Input
                            label={t('branches.form.contacts.website', 'Сайт филиала')}
                            name="website_url"
                            value={contactValue('website_url')}
                            onChange={(event) => { setForm((current) => ({ ...current, website_url: event.target.value })); setProblems((p) => ({ ...p, website: undefined })); }}
                            helperText={contactHelper('website_url')}
                            error={problems.website}
                            placeholder="https://example.com"
                            type="url"
                        />
                    </div>
                </div>
            </details>

            {creating ? null : (
                <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] p-4 text-sm font-medium text-[var(--text-secondary)]">
                    <input
                        type="checkbox"
                        checked={!!form.is_active}
                        onChange={(e) => setForm(f => ({...f, is_active: e.target.checked }))}
                        className="h-5 w-5 rounded border-[var(--border-default)]"
                    />
                    {t('branches.form.active', 'Активен (отображается клиентам)')}
                </label>
            )}

            {/* Next to the button: on a phone the top of the form is off the screen when it is pressed. */}
            {err ? <AlertBanner variant="danger" message={err} compact /> : null}
            <Button type="submit" disabled={saving} isLoading={saving}>
                {saving ? t('branches.form.saving', 'Сохраняем…') : t('branches.form.save', 'Сохранить')}
            </Button>
        </form>
    );
}
