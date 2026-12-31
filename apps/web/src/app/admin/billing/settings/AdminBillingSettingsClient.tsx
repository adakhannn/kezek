'use client';

import { useCallback, useEffect, useState } from 'react';

import { AdminDangerZone } from '../../_components/AdminDangerZone';
import { AdminFormSection } from '../../_components/AdminFormSection';

import { AdminPlansEditor, microToUsd, usdToMicro } from './AdminPlansEditor';
import { AdminPromoCodes } from './AdminPromoCodes';
import { AdminTelegramBot } from './AdminTelegramBot';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { Select } from '@/components/ui/Select';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { AiSpending } from '@/lib/aiSpending';
import { billingErrorMessage, billingRequest, billingSend, type BillingApiResult } from '@/lib/billing/billingClient';
import { bishkekToday, formatBillingDate } from '@/lib/billing/billingFormat';
import { BUSINESS_OFFER_PATH, TARIFF_RULES_PATH } from '@/lib/billing/billingLinks';
import type { BillingSeller } from '@/lib/billing/billingTypes';

export type AdminBillingSettings = {
    launched_at: string | null;
    seller: BillingSeller;
    tax_profile: { mode?: 'none' | 'vat_included'; vat_percent?: number; sales_tax_percent?: number; effective_from?: string };
    offer_version: string | null;
    offer_url: string | null;
    tariff_rules_url: string | null;
    grace_days: number;
    trial_days: number;
    launch_trial_days: number;
    renewal_notice_days: number;
    /** «Запись через WhatsApp» on the whole platform (20261231130000); absent on an older database. */
    whatsapp_assistant_enabled?: boolean;
    /** «Запись через Telegram», the same (20261231150000). */
    telegram_assistant_enabled?: boolean;
    updated_at?: string | null;
} & Partial<Record<AiSettingKey, number>>;

/**
 * What costs Kelchi money by the piece: WhatsApp messages before launch, the AI quotas before launch and the trial bound (questions / client messages a
 * month) and their internal cost caps (micro-USD, edited in dollars). A trial gets the smaller of the plan and the trial value.
 */
const AI_SETTINGS = [
    { key: 'whatsapp_prelaunch_quota', kind: 'quota', label: 'adminBilling.ai.whatsappPrelaunch' },
    { key: 'assistant_prelaunch_quota', kind: 'quota', label: 'adminBilling.ai.assistantPrelaunch' },
    { key: 'assistant_trial_quota', kind: 'quota', label: 'adminBilling.ai.assistantTrial' },
    { key: 'client_assistant_prelaunch_quota', kind: 'quota', label: 'adminBilling.ai.clientPrelaunch' },
    { key: 'client_assistant_trial_quota', kind: 'quota', label: 'adminBilling.ai.clientTrial' },
    { key: 'assistant_prelaunch_cost_cap_micro_usd', kind: 'cap', label: 'adminBilling.ai.assistantPrelaunchCap' },
    { key: 'assistant_trial_cost_cap_micro_usd', kind: 'cap', label: 'adminBilling.ai.assistantTrialCap' },
    { key: 'client_assistant_prelaunch_cost_cap_micro_usd', kind: 'cap', label: 'adminBilling.ai.clientPrelaunchCap' },
    { key: 'client_assistant_trial_cost_cap_micro_usd', kind: 'cap', label: 'adminBilling.ai.clientTrialCap' },
    // The global monthly bound of the weekly digest's AI tips (20261231120000, docs/digest/WEEKLY_DIGEST.md).
    { key: 'weekly_digest_monthly_cost_cap_micro_usd', kind: 'cap', label: 'adminBilling.ai.weeklyDigestCap' },
    // Stops nothing: from this sum of the month the super administrators get a letter (20261231920000, docs/OPERATIONS.md «Расход на ИИ»).
    { key: 'ai_alert_micro_usd', kind: 'cap', label: 'adminBilling.ai.alertFrom' },
] as const;
type AiSettingKey = typeof AI_SETTINGS[number]['key'];

/** weekly_digest_month_stats: this UTC month of «Итоги недели», for the super-admin only (dollars are fine here). */
export type WeeklyDigestMonthStats = {
    month: string; sent: number; failed: number; skipped: number; in_progress: number; advice_written: number;
    cost_micro_usd: number; cap_micro_usd: number;
};

export function isDigestStats(value: unknown): value is WeeklyDigestMonthStats {
    const stats = value as Partial<WeeklyDigestMonthStats> | null;
    return !!stats && typeof stats.month === 'string' && typeof stats.sent === 'number' && typeof stats.cost_micro_usd === 'number';
}

/** The line under the AI caps: the template adminBilling.ai.weeklyDigestStats filled in (dollars from micro-USD). */
export function weeklyDigestStatsLine(stats: WeeklyDigestMonthStats, template: string): string {
    return Object.entries({
        month: stats.month, sent: stats.sent, failed: stats.failed, skipped: stats.skipped, inProgress: stats.in_progress,
        advice: stats.advice_written, cost: microToUsd(stats.cost_micro_usd), cap: microToUsd(stats.cap_micro_usd),
    }).reduce((line, [name, value]) => line.replace(`{${name}}`, String(value)), template);
}

/** The AI bill of the calendar month, by what it was spent on: the template adminBilling.ai.spending filled in. */
export function aiSpendingLine(spending: AiSpending, template: string): string {
    const usd = (microUsd: number) => (microUsd / 1_000_000).toFixed(2);
    return Object.entries({
        month: spending.month.slice(0, 7), total: usd(spending.total), clientChat: usd(spending.client_chat), homeChat: usd(spending.home_chat),
        cabinet: usd(spending.cabinet), tips: usd(spending.weekly_tips),
    }).reduce((line, [name, value]) => line.replace(`{${name}}`, value), template);
}

type SettingsAnswer = { settings: AdminBillingSettings; weekly_digest_stats?: unknown; ai_spending?: AiSpending | null };

const SETTINGS_URL = '/admin/api/billing/settings';

const SELLER_FIELDS =['name', 'inn', 'address', 'bank_name', 'bik', 'account', 'qr_payload', 'qr_image_url', 'phone', 'email'] as const;
type SellerField = typeof SELLER_FIELDS[number];

const SELLER_LABEL_KEYS: Record<SellerField, string> = {
    name: 'adminBilling.seller.name',
    inn: 'billing.party.inn',
    address: 'billing.party.address',
    bank_name: 'billing.party.bank',
    bik: 'billing.party.bik',
    account: 'billing.party.account',
    qr_payload: 'adminBilling.seller.qrPayload',
    qr_image_url: 'adminBilling.seller.qrImage',
    phone: 'billing.party.phone',
    email: 'billing.party.email',
};

type FormState = {
    seller: Record<SellerField, string>;
    taxMode: 'none' | 'vat_included';
    vat: string;
    salesTax: string;
    effectiveFrom: string;
    offerVersion: string;
    offerUrl: string;
    rulesUrl: string;
    graceDays: string;
    trialDays: string;
    launchTrialDays: string;
    noticeDays: string;
    ai: Record<AiSettingKey, string>;
    /** The platform switch of «Запись через WhatsApp»; absent = the API did not return it. */
    whatsapp?: boolean;
    /** The same for «Запись через Telegram». */
    telegram?: boolean;
};

/** The platform switches of the booking assistant: the form field and the setting it saves. */
const MESSENGER_SWITCHES = [['whatsapp', 'whatsapp_assistant_enabled'], ['telegram', 'telegram_assistant_enabled']] as const;

function toForm(settings: AdminBillingSettings): FormState {
    const seller = Object.fromEntries(SELLER_FIELDS.map(field => [field, String(settings.seller?.[field] ?? '')])) as Record<SellerField, string>;
    return {
        seller,
        taxMode: settings.tax_profile?.mode === 'vat_included' ? 'vat_included' : 'none',
        vat: String(settings.tax_profile?.vat_percent ?? ''),
        salesTax: String(settings.tax_profile?.sales_tax_percent ?? ''),
        effectiveFrom: settings.tax_profile?.effective_from ?? bishkekToday(),
        offerVersion: settings.offer_version ?? '',
        offerUrl: settings.offer_url ?? '',
        rulesUrl: settings.tariff_rules_url ?? '',
        graceDays: String(settings.grace_days),
        trialDays: String(settings.trial_days),
        launchTrialDays: String(settings.launch_trial_days),
        noticeDays: String(settings.renewal_notice_days),
        ai: Object.fromEntries(AI_SETTINGS.map(({ key, kind }) => {
            const value = settings[key];
            return [key, kind === 'cap' ? microToUsd(value) : typeof value === 'number' ? String(value) : ''];
        })) as Record<AiSettingKey, string>,
        whatsapp: settings.whatsapp_assistant_enabled === true,
        telegram: settings.telegram_assistant_enabled === true,
    };
}

/**
 * The PUT body of the form: seller and tax profile are replaced whole (empty seller fields are left
 * out, the API validates URL and e-mail), the offer version only when it changed (a used version is
 * refused), day counts as integers.
 */
export function settingsPatch(form: FormState, current: AdminBillingSettings): Record<string, unknown> {
    const seller = Object.fromEntries(SELLER_FIELDS.map(field => [field, form.seller[field].trim()]).filter(([, value]) => value));
    const tax: Record<string, unknown> = { mode: form.taxMode, effective_from: form.effectiveFrom };
    if (form.taxMode === 'vat_included') {
        tax.vat_percent = Number(form.vat || 0);
        tax.sales_tax_percent = Number(form.salesTax || 0);
    }
    const patch: Record<string, unknown> = {
        seller,
        tax_profile: tax,
        offer_url: form.offerUrl.trim() || null,
        tariff_rules_url: form.rulesUrl.trim() || null,
        grace_days: Number.parseInt(form.graceDays, 10),
        trial_days: Number.parseInt(form.trialDays, 10),
        launch_trial_days: Number.parseInt(form.launchTrialDays, 10),
        renewal_notice_days: Number.parseInt(form.noticeDays, 10),
    };
    if (form.offerVersion.trim() && form.offerVersion.trim() !== (current.offer_version ?? '')) patch.offer_version = form.offerVersion.trim();
    // AI values only when they changed (and only when the API returned them), so the form also saves against a
    // database without 20261231110000.
    for (const { key, kind } of AI_SETTINGS) {
        if (typeof current[key] !== 'number') continue;
        const value = kind === 'cap' ? usdToMicro(form.ai[key]) : Number.parseInt(form.ai[key], 10);
        if (value !== current[key]) patch[key] = value;
    }
    for (const [field, setting] of MESSENGER_SWITCHES) {
        if (typeof current[setting] === 'boolean' && typeof form[field] === 'boolean' && form[field] !== current[setting]) patch[setting] = form[field];
    }
    return patch;
}

/** Super admin: seller details, tax profile, offer, day counts, plan catalog, promo codes, launch, export. */
export function AdminBillingSettingsClient() {
    const { t, locale } = useLanguage();
    const [settings, setSettings] = useState<AdminBillingSettings | null>(null);
    const [form, setForm] = useState<FormState | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [flash, setFlash] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [launchOpen, setLaunchOpen] = useState(false);
    const [launchWord, setLaunchWord] = useState('');
    const [launchError, setLaunchError] = useState<string | null>(null);
    const [launching, setLaunching] = useState(false);
    const today = bishkekToday();
    const [exportKind, setExportKind] = useState<'invoices' | 'payments'>('invoices');
    const [exportFrom, setExportFrom] = useState(`${today.slice(0, 8)}01`);
    const [exportTo, setExportTo] = useState(today);

    const [digestStats, setDigestStats] = useState<WeeklyDigestMonthStats | null>(null);
    const [aiSpending, setAiSpending] = useState<AiSpending | null>(null);
    const apply = useCallback((result: BillingApiResult<SettingsAnswer>) => {
        if (!result.ok) { setLoadError(billingErrorMessage(result, t)); return; }
        setLoadError(null);
        setDigestStats(isDigestStats(result.data.weekly_digest_stats) ? result.data.weekly_digest_stats : null);
        setAiSpending(result.data.ai_spending ?? null);
        setSettings(result.data.settings);
        setForm(toForm(result.data.settings));
    }, [t]);

    useEffect(() => {
        let active = true;
        void billingRequest<SettingsAnswer>(SETTINGS_URL).then(result => { if (active) apply(result); });
        return () => { active = false; };
    }, [apply]);

    const load = () => billingRequest<SettingsAnswer>(SETTINGS_URL).then(apply);

    if (loadError) return <LoadFailedNotice message={loadError} onRetry={() => void load()} />;
    if (!settings || !form) return <p className="type-body p-6 text-[var(--text-muted)]">{t('adminBilling.table.loading', 'Загрузка…')}</p>;

    const set = (patch: Partial<FormState>) => setForm(current => (current ? { ...current, ...patch } : current));
    const setSeller = (field: SellerField, value: string) => setForm(current => (current ? { ...current, seller: { ...current.seller, [field]: value } } : current));

    async function save(event: React.FormEvent) {
        event.preventDefault();
        if (!form || !settings) return;
        setSaving(true);
        setSaveError(null);
        const result = await billingSend<{ settings: AdminBillingSettings }>('/admin/api/billing/settings', settingsPatch(form, settings), 'PUT');
        setSaving(false);
        if (!result.ok) { setSaveError(billingErrorMessage(result, t)); return; }
        setSettings(result.data.settings);
        setForm(toForm(result.data.settings));
        setFlash(t('adminBilling.settings.saved', 'Настройки сохранены. Выпущенные счета не меняются.'));
    }

    async function launch() {
        if (launchWord.trim() !== 'LAUNCH') { setLaunchError(t('adminBilling.launch.typeWord', 'Введите слово LAUNCH заглавными буквами.')); return; }
        setLaunching(true);
        setLaunchError(null);
        const result = await billingSend<{ already_launched: boolean; launched_at: string; trials_started: number }>('/admin/api/billing/launch', { confirm: 'LAUNCH' });
        setLaunching(false);
        if (!result.ok) { setLaunchError(billingErrorMessage(result, t)); return; }
        setLaunchOpen(false);
        setLaunchWord('');
        setFlash(result.data.already_launched
            ? t('adminBilling.launch.already', 'Тарифы уже были запущены.')
            : t('adminBilling.launch.done', 'Тарифы запущены. Пробный период получили бизнесов: {count}.').replace('{count}', String(result.data.trials_started)));
        await load();
    }

    const sellerReady = Boolean(settings.seller?.name && settings.seller?.inn && settings.seller?.account);
    const exportHref = `/admin/api/billing/export?${new URLSearchParams({ kind: exportKind, from: exportFrom, to: exportTo }).toString()}`;

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('adminBilling.settings.title', 'Настройки тарифов')}
                description={t('adminBilling.settings.description', 'Реквизиты Kelchi, налоговый профиль, оферта, сроки, каталог тарифов, промокоды, запуск и выгрузки.')}
                actions={<Link href="/admin/billing" className={buttonStyles({ variant: 'ghost', size: 'sm' })}>{t('adminBilling.card.back', '← Все подписки')}</Link>}
            />
            {flash ? <AlertBanner variant="success" message={flash} onClose={() => setFlash(null)} closeLabel={t('common.close', 'Закрыть')} /> : null}

            <form onSubmit={save} className="space-y-6" data-testid="admin-billing-settings-form">
                <AdminFormSection title={t('adminBilling.settings.seller', 'Реквизиты продавца')} description={t('adminBilling.settings.sellerHint', 'Без наименования, ИНН и счёта счета не выставляются. В счёт попадает снимок на момент выпуска.')}>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {SELLER_FIELDS.map(field => (
                            <Input
                                key={field}
                                name={`seller_${field}`}
                                label={t(SELLER_LABEL_KEYS[field])}
                                value={form.seller[field]}
                                type={field === 'email' ? 'email' : field === 'qr_image_url' ? 'url' : 'text'}
                                onChange={event => setSeller(field, event.target.value)}
                                containerClassName={field === 'qr_payload' || field === 'address' ? 'sm:col-span-2' : undefined}
                            />
                        ))}
                    </div>
                </AdminFormSection>

                <AdminFormSection title={t('adminBilling.settings.tax', 'Налоговый профиль')} description={t('adminBilling.settings.taxHint', 'Формулировка в счёте и до оплаты. Проверьте с бухгалтером.')}>
                    <div className="grid gap-3 sm:grid-cols-4">
                        <Select label={t('adminBilling.settings.taxMode', 'Режим')} value={form.taxMode} onChange={event => set({ taxMode: event.target.value === 'vat_included' ? 'vat_included' : 'none' })}>
                            <option value="none">{t('billing.tax.none', 'НДС не облагается')}</option>
                            <option value="vat_included">{t('adminBilling.settings.vatIncluded', 'Цена включает НДС и НсП')}</option>
                        </Select>
                        {form.taxMode === 'vat_included' ? (
                            <>
                                <Input type="number" min={0} max={99} label={t('adminBilling.settings.vat', 'НДС, %')} value={form.vat} onChange={event => set({ vat: event.target.value })} />
                                <Input type="number" min={0} max={99} label={t('adminBilling.settings.salesTax', 'НсП, %')} value={form.salesTax} onChange={event => set({ salesTax: event.target.value })} />
                            </>
                        ) : null}
                        <Input type="date" label={t('adminBilling.settings.effectiveFrom', 'Действует с')} value={form.effectiveFrom} onChange={event => set({ effectiveFrom: event.target.value })} />
                    </div>
                </AdminFormSection>

                <AdminFormSection title={t('adminBilling.settings.offer', 'Оферта и сроки')} description={t('adminBilling.settings.offerHint', 'Новая редакция оферты — новый номер версии: владельцы примут её заново. Пустые ссылки ведут на страницы сайта.')}>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <Input label={t('billing.field.offerVersion', 'Версия оферты')} value={form.offerVersion} maxLength={40} onChange={event => set({ offerVersion: event.target.value })} helperText={t('adminBilling.settings.versionHint', 'Латиница, цифры, «.», «_», «-».')} />
                        <Input label={t('adminBilling.settings.offerUrl', 'Ссылка на оферту')} value={form.offerUrl} maxLength={500} placeholder={BUSINESS_OFFER_PATH} onChange={event => set({ offerUrl: event.target.value })} />
                        <Input label={t('adminBilling.settings.rulesUrl', 'Ссылка на правила тарифов')} value={form.rulesUrl} maxLength={500} placeholder={TARIFF_RULES_PATH} onChange={event => set({ rulesUrl: event.target.value })} />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-4">
                        <Input type="number" min={0} max={60} label={t('adminBilling.settings.graceDays', 'Грейс-период, дней')} value={form.graceDays} onChange={event => set({ graceDays: event.target.value })} />
                        <Input type="number" min={0} max={365} label={t('adminBilling.settings.trialDays', 'Пробный период, дней')} value={form.trialDays} onChange={event => set({ trialDays: event.target.value })} />
                        <Input type="number" min={0} max={365} label={t('adminBilling.settings.launchTrialDays', 'Подарок при запуске, дней')} value={form.launchTrialDays} onChange={event => set({ launchTrialDays: event.target.value })} />
                        <Input type="number" min={1} max={60} label={t('adminBilling.settings.noticeDays', 'Счёт на продление за, дней')} value={form.noticeDays} onChange={event => set({ noticeDays: event.target.value })} />
                    </div>
                </AdminFormSection>

                {AI_SETTINGS.some(({ key }) => typeof settings[key] === 'number') ? (
                    <AdminFormSection title={t('adminBilling.ai.title', 'WhatsApp и ИИ до запуска и в пробный период')} description={t('adminBilling.ai.hint', 'Количество вопросов и сообщений видят клиенты на странице тарифов. Потолки расходов в долларах — внутренние: клиентам не показываются; 0 выключает функцию, и клиенты видят «не входит».')}>
                        <div className="grid gap-3 sm:grid-cols-4" data-testid="admin-billing-ai-settings">
                            {AI_SETTINGS.map(({ key, kind, label }) => (
                                <Input
                                    key={key}
                                    name={key}
                                    type="number"
                                    min={0}
                                    step={kind === 'cap' ? '0.01' : '1'}
                                    label={t(label)}
                                    value={form.ai[key]}
                                    onChange={event => setForm(current => (current ? { ...current, ai: { ...current.ai, [key]: event.target.value } } : current))}
                                />
                            ))}
                        </div>
                        {aiSpending ? (
                            <p className="type-body text-[var(--text-secondary)]" data-testid="admin-ai-spending">
                                {aiSpendingLine(aiSpending, t('adminBilling.ai.spending'))}
                            </p>
                        ) : null}
                        {digestStats ? (
                            <p className="type-caption text-[var(--text-muted)]" data-testid="admin-weekly-digest-stats">
                                {weeklyDigestStatsLine(digestStats, t('adminBilling.ai.weeklyDigestStats'))}
                            </p>
                        ) : null}
                        {MESSENGER_SWITCHES.map(([field, setting]) => (typeof settings[setting] === 'boolean' ? (
                            <label key={field} className="flex items-start gap-2 type-body" data-testid={`admin-${field}-assistant-switch`}>
                                <input
                                    type="checkbox"
                                    name={setting}
                                    className="mt-1"
                                    checked={form[field] === true}
                                    onChange={event => setForm(current => (current ? { ...current, [field]: event.target.checked } : current))}
                                />
                                <span>
                                    {t(`adminBilling.ai.${field}`)}
                                    <span className="block type-caption text-[var(--text-muted)]">{t(`adminBilling.ai.${field}Hint`)}</span>
                                </span>
                            </label>
                        ) : null))}
                    </AdminFormSection>
                ) : null}

                {saveError ? <AlertBanner variant="danger" message={saveError} /> : null}
                <div className="flex justify-end"><Button type="submit" isLoading={saving}>{t('adminBilling.settings.save', 'Сохранить настройки')}</Button></div>
            </form>

            <AdminTelegramBot />
            <AdminPlansEditor onSaved={setFlash} />
            <AdminPromoCodes onSaved={setFlash} />

            <AdminFormSection title={t('adminBilling.export.title', 'Выгрузка для бухгалтера')} description={t('adminBilling.export.hint', 'CSV (UTF-8, разделитель «;»), не больше 366 дней; даты по Бишкеку.')}>
                <div className="grid gap-3 sm:grid-cols-[12rem_1fr_1fr_auto] sm:items-end">
                    <Select label={t('adminBilling.export.kind', 'Что выгрузить')} value={exportKind} onChange={event => setExportKind(event.target.value === 'payments' ? 'payments' : 'invoices')}>
                        <option value="invoices">{t('billing.history.invoices', 'Счета')}</option>
                        <option value="payments">{t('billing.history.payments', 'Оплаты')}</option>
                    </Select>
                    <Input type="date" label={t('adminBilling.export.from', 'С')} value={exportFrom} onChange={event => setExportFrom(event.target.value)} />
                    <Input type="date" label={t('adminBilling.export.to', 'По')} value={exportTo} onChange={event => setExportTo(event.target.value)} />
                    <a href={exportHref} className={buttonStyles({ variant: 'secondary' })} data-testid="admin-billing-export" download>
                        {t('adminBilling.export.download', 'Скачать CSV')}
                    </a>
                </div>
            </AdminFormSection>

            {settings.launched_at ? (
                <AlertBanner variant="success" title={t('adminBilling.launch.launchedTitle', 'Тарифы запущены')} message={t('adminBilling.launch.launchedAt', 'Запущены {date}.').replace('{date}', formatBillingDate(settings.launched_at, locale, true))} />
            ) : (
                <AdminDangerZone title={t('adminBilling.launch.title', 'Запустить тарифы')} description={t('adminBilling.launch.description', 'Необратимо. После запуска действуют лимиты и счета; каждый существующий бизнес получает пробный период «Команды».')}>
                    {!sellerReady || !settings.offer_version ? (
                        <AlertBanner className="mb-3" variant="warning" compact message={t('adminBilling.launch.notReady', 'Перед запуском заполните реквизиты продавца и версию оферты, иначе владельцы не смогут получить счёт.')} />
                    ) : null}
                    <Button type="button" variant="danger" onClick={() => setLaunchOpen(true)} data-testid="admin-billing-launch">{t('adminBilling.launch.button', 'Запустить тарифы…')}</Button>
                </AdminDangerZone>
            )}

            <Dialog
                open={launchOpen}
                onClose={() => { if (!launching) setLaunchOpen(false); }}
                dismissible={!launching}
                title={t('adminBilling.launch.confirmTitle', 'Запустить тарифы для всех бизнесов?')}
                size="md"
                footer={(
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button type="button" variant="secondary" onClick={() => setLaunchOpen(false)} disabled={launching}>{t('common.cancel', 'Отмена')}</Button>
                        <Button type="button" variant="danger" onClick={() => void launch()} isLoading={launching} disabled={launchWord.trim() !== 'LAUNCH'} data-testid="admin-billing-launch-confirm">
                            {t('adminBilling.launch.confirm', 'Запустить')}
                        </Button>
                    </div>
                )}
            >
                <div className="space-y-3">
                    <ul className="type-body list-disc space-y-1.5 pl-5 text-[var(--text-secondary)]">
                        <li>{t('adminBilling.launch.c1', 'Каждый существующий бизнес без подписки получит {days} дней тарифа «Команда» бесплатно.').replace('{days}', String(settings.launch_trial_days))}</li>
                        <li>{t('adminBilling.launch.c2', 'Начнут действовать лимиты тарифов: активные мастера, филиалы, платные разделы. У сообщений в WhatsApp, ИИ-помощника и чат-записи лимиты есть и сейчас, они станут такими, как в тарифе.')}</li>
                        <li>{t('adminBilling.launch.c3', 'Новые бизнесы будут получать {days} дней пробного периода при одобрении.').replace('{days}', String(settings.trial_days))}</li>
                        <li>{t('adminBilling.launch.c4', 'Ежедневное задание начнёт выставлять счета на продление и отправлять напоминания владельцам.')}</li>
                        <li>{t('adminBilling.launch.c5', 'Отменить запуск из панели нельзя — только вручную по инструкции эксплуатации.')}</li>
                    </ul>
                    {launchError ? <AlertBanner variant="danger" message={launchError} compact /> : null}
                    <Input
                        label={t('adminBilling.launch.typeLabel', 'Чтобы подтвердить, введите LAUNCH')}
                        value={launchWord}
                        onChange={event => setLaunchWord(event.target.value)}
                        autoComplete="off"
                        name="launch_confirm"
                    />
                </div>
            </Dialog>
        </div>
    );
}
