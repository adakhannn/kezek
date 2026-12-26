'use client';

import { categoryName } from '@shared-client/categoryNames';
import { isPhoneIncomplete, phoneFieldView } from '@shared-client/phoneInput';
import { useState } from 'react';

import { useLanguage, type I18nKey } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { PhoneField } from '@/components/ui/PhoneField';
import { Select } from '@/components/ui/Select';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { focusFirstProblem } from '@/lib/focusFirstProblem';

export type BusinessCategoryOption = {
    slug: string;
    name: string;
};

const PROPOSE_CATEGORY_VALUE = '__propose_category__';

/** Whole minutes (at least 1) from the body's retryAfter or the Retry-After header, in seconds. */
function applicationRetryMinutes(retryAfter: unknown, header?: string | null): number {
    const seconds = [retryAfter, header].map(Number).find((value) => Number.isFinite(value) && value > 0);
    return seconds ? Math.max(1, Math.ceil(seconds / 60)) : 1;
}

const APPLICATION_ERROR_KEYS: Partial<Record<string, I18nKey>> = {
    auth_required: 'business.apply.error.authRequired',
    invalid_request: 'business.apply.error.invalidRequest',
    required_fields: 'business.apply.error.requiredFields',
    service_unavailable: 'business.apply.error.serviceUnavailable',
    business_exists: 'business.apply.error.businessExists',
    recent_duplicate: 'business.apply.error.recentDuplicate',
    pending_duplicate: 'business.apply.error.pendingDuplicate',
    blocked: 'business.apply.error.blocked',
    active_limit: 'business.apply.error.activeLimit',
    monthly_limit: 'business.apply.error.monthlyLimit',
    cooldown_24h: 'business.apply.error.cooldown24h',
    rate_limited: 'business.apply.error.rateLimited',
    payload_too_large: 'business.apply.error.payloadTooLarge',
};

const emptyForm = {
    contact_name: '',
    phone: '',
    business_name: '',
    comment: '',
    website: '',
    instagram: '',
    two_gis: '',
    google_maps: '',
    yandex_maps: '',
};

export type BusinessApplicationInitialValues = Partial<Pick<typeof emptyForm, 'contact_name' | 'phone' | 'business_name'>> & {
    /** What an earlier application named: a slug of the list or the person's own words. */
    category?: string | null;
};

type Problems = Partial<Record<'business_name' | 'category' | 'contact_name' | 'phone', I18nKey>>;

/** POST /api/business-applications. Four things are asked; the comment and the links are folded and may stay empty. */
export function BusinessApplicationForm({
    categories,
    initialValues,
    onSent,
}: {
    categories: BusinessCategoryOption[];
    initialValues?: BusinessApplicationInitialValues;
    onSent: (sent: { id: string | null; business_name: string; category: string }) => void;
}) {
    const { t, locale } = useLanguage();
    const [form, setForm] = useState(() => ({
        ...emptyForm,
        contact_name: initialValues?.contact_name ?? '',
        phone: initialValues?.phone ?? '',
        business_name: initialValues?.business_name ?? '',
    }));
    const named = initialValues?.category?.trim() ?? '';
    const listed = categories.some(({ slug }) => slug === named);
    const [categoryChoice, setCategoryChoice] = useState(listed ? named : named || !categories.length ? PROPOSE_CATEGORY_VALUE : '');
    const [proposedCategory, setProposedCategory] = useState(listed ? '' : named);
    const [problems, setProblems] = useState<Problems>({});
    const [sending, setSending] = useState(false);
    const [errorKey, setErrorKey] = useState<I18nKey | null>(null);
    // Minutes to wait after rate_limited (the {minutes} of business.apply.error.rateLimited).
    const [retryMinutes, setRetryMinutes] = useState(1);
    const proposing = categoryChoice === PROPOSE_CATEGORY_VALUE;

    function set(name: keyof typeof emptyForm, value: string) {
        setForm((current) => ({ ...current, [name]: value }));
        setProblems((current) => ({ ...current, [name]: undefined }));
    }
    function field(name: keyof typeof emptyForm) {
        return {
            value: form[name],
            onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(name, event.target.value),
        };
    }
    const problem = (name: keyof Problems) => (problems[name] ? t(problems[name]) : undefined);

    function findProblems(category: string): Problems {
        const found: Problems = {};
        if (!form.business_name.trim()) found.business_name = 'business.apply.problem.businessName';
        if (!category) found.category = proposing ? 'business.apply.error.proposedCategoryRequired' : 'business.apply.problem.category';
        if (!form.contact_name.trim()) found.contact_name = 'business.apply.problem.contactName';
        if (!form.phone.trim()) found.phone = 'business.apply.problem.phone';
        else if (isPhoneIncomplete(form.phone)) found.phone = phoneFieldView(form.phone).local ? 'phoneField.invalid' : 'phoneField.invalidForeign';
        return found;
    }

    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setErrorKey(null);
        const category = proposing ? proposedCategory.trim() : categoryChoice;
        const found = findProblems(category);
        setProblems(found);
        if (Object.keys(found).length) {
            focusFirstProblem(event.currentTarget);
            return;
        }

        setSending(true);
        try {
            const response = await fetch('/api/business-applications', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ...form, category }),
            });
            const payload = (await response.json()) as { ok?: boolean; id?: string | null; code?: string; retryAfter?: unknown };
            if (!response.ok || !payload.ok) {
                setRetryMinutes(applicationRetryMinutes(payload.retryAfter, response.headers?.get?.('Retry-After')));
                setErrorKey((payload.code ? APPLICATION_ERROR_KEYS[payload.code] : undefined) ?? 'business.apply.error.submit');
                return;
            }
            onSent({ id: payload.id ?? null, business_name: form.business_name.trim(), category });
        } catch {
            setErrorKey('business.apply.error.submit');
        } finally {
            setSending(false);
        }
    }

    return (
        <form
            noValidate
            onSubmit={submit}
            className="space-y-5 sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-6"
        >
            <Input
                label={t('business.apply.field.businessName')}
                required
                maxLength={180}
                autoComplete="organization"
                error={problem('business_name')}
                {...field('business_name')}
            />
            <Select
                id="business-category"
                label={t('business.apply.field.category')}
                required
                value={categoryChoice}
                onChange={(event) => {
                    setCategoryChoice(event.target.value);
                    setProblems((current) => ({ ...current, category: undefined }));
                }}
                error={proposing ? undefined : problem('category')}
            >
                <option value="" disabled>{t('business.apply.category.placeholder')}</option>
                {categories.map(({ slug, name }) => (
                    <option key={slug} value={slug}>{categoryName(slug, name, locale)}</option>
                ))}
                <option value={PROPOSE_CATEGORY_VALUE}>{t('business.apply.category.propose')}</option>
            </Select>
            {proposing ? (
                <Input
                    label={t('business.apply.proposedCategory.label')}
                    required
                    maxLength={120}
                    value={proposedCategory}
                    onChange={(event) => {
                        setProposedCategory(event.target.value);
                        setProblems((current) => ({ ...current, category: undefined }));
                    }}
                    placeholder={t('business.apply.proposedCategory.placeholder')}
                    error={problem('category')}
                />
            ) : null}
            <Input
                label={t('business.apply.field.contactName')}
                required
                maxLength={120}
                autoComplete="name"
                error={problem('contact_name')}
                {...field('contact_name')}
            />
            <PhoneField
                label={t('business.apply.field.phone')}
                required
                helperText={t('business.apply.field.phoneHint')}
                value={form.phone}
                onChange={(phone) => set('phone', phone)}
                error={problem('phone')}
            />

            <details className="group rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                    <span>
                        <span className="block font-semibold text-[var(--text-primary)]">{t('business.apply.more.title')}</span>
                        <span className="type-caption block text-[var(--text-secondary)]">{t('business.apply.more.hint')}</span>
                    </span>
                    <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                </summary>
                <div className="space-y-4 border-t border-[var(--border-subtle)] p-4">
                    <label className="block">
                        <span className="type-caption mb-1.5 block font-medium text-[var(--text-secondary)]">{t('business.apply.field.comment')}</span>
                        <textarea
                            className="min-h-24 w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-[16px] text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none sm:text-sm"
                            maxLength={2000}
                            {...field('comment')}
                        />
                    </label>
                    <p className="type-caption text-[var(--text-secondary)]">{t('business.apply.links.description')}</p>
                    <Input label="Instagram" autoCapitalize="none" placeholder={t('business.apply.links.instagramPlaceholder')} {...field('instagram')} />
                    <Input label={t('business.apply.links.twoGis', '2ГИС')} placeholder={t('business.apply.links.twoGisPlaceholder')} {...field('two_gis')} />
                    <Input label={t('business.apply.links.googleMaps')} type="url" placeholder="https://maps.google.com/..." {...field('google_maps')} />
                    <Input label={t('business.apply.links.yandexMaps')} type="url" placeholder="https://yandex.ru/maps/..." {...field('yandex_maps')} />
                </div>
            </details>
            <div className="hidden" aria-hidden="true">
                <Input label="Website" tabIndex={-1} autoComplete="off" {...field('website')} />
            </div>

            {errorKey ? (
                <AlertBanner
                    variant="danger"
                    message={t(errorKey).replace('{minutes}', String(retryMinutes))}
                    action={errorKey === 'business.apply.error.businessExists' ? (
                        <Link href="/business/owner-apply" className={buttonStyles({ size: 'sm', variant: 'outline' })}>
                            {t('business.apply.existing.link')}
                        </Link>
                    ) : undefined}
                    onClose={() => setErrorKey(null)}
                />
            ) : null}
            <Button type="submit" size="lg" fullWidth isLoading={sending} disabled={sending}>
                {t('business.apply.submit')}
            </Button>
            <p className="type-caption text-[var(--text-muted)]">{t('business.apply.consent')}</p>
        </form>
    );
}
