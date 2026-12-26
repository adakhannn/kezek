// apps/web/src/app/dashboard/services/ServiceForm.tsx
'use client';

import { BUSINESS_AUDIENCES, type BusinessAudience } from '@shared-client/audience';
import { isSpecialtySlug, SPECIALTY_SLUGS, type SpecialtySlug } from '@shared-client/rankings';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { TickList } from '@/components/ui/TickList';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { AUDIENCE_OPTION_KEYS } from '@/lib/audienceLabels';
import { focusFirstProblem } from '@/lib/focusFirstProblem';
import { pagesChanged } from '@/lib/pagesChanged';
import { validateName } from '@/lib/validation';

type Branch = { id: string; name: string };
export type ServiceMaster = { id: string; name: string; branch_id: string };

type Initial = {
    id?: string;             // если есть — режим редактирования
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from: number;
    price_to: number;
    active: boolean;
    branch_id: string;       // одиночный (используется только в edit)
    branch_ids?: string[];   // множественный (используется только в create)
    audience?: BusinessAudience; // для кого услуга (docs/AUDIENCE_SPLIT.md)
    specialty?: SpecialtySlug | null; // специальность для рейтинга мастеров (docs/RATINGS_V2.md §3)
};

type ServiceFormState = Omit<Initial, 'duration_min'> & {
    duration_min: string;
};

type ServiceFieldErrors = Partial<Record<'nameRu' | 'nameKy' | 'nameEn' | 'duration' | 'priceFrom' | 'priceTo' | 'branches', string>>;

/**
 * A service. A new one is asked its name, time and price and who does it; the names in other languages, the audience and the
 * specialty are folded, and it is open to clients at once.
 */
export default function ServiceForm({
                                        initial,
                                        branches,
                                        masters = [],
                                        apiBase,
                                        businessAudience = 'all',
                                    }: {
    initial: Initial;
    branches: Branch[];
    /** Working masters of the business, for a new service only: an existing one has its own list below the form. */
    masters?: ServiceMaster[];
    apiBase: string; // '/api/services'
    /** The salon's side: «Для кого услуга» is asked only when the salon is for everyone. */
    businessAudience?: BusinessAudience;
}) {
    const r = useRouter();
    const { t } = useLanguage();

    const isEdit = !!initial.id;

    const [form, setForm] = useState<ServiceFormState>({
        ...initial,
        duration_min: initial.duration_min > 0 ? String(initial.duration_min) : '',
        branch_ids: initial.branch_ids ?? [],
        audience: initial.audience ?? 'all',
        specialty: initial.specialty ?? null,
    });

    // Храним цены как строки для удобного редактирования
    const [priceFromStr, setPriceFromStr] = useState<string>(initial.price_from === 0 ? '' : String(initial.price_from));
    const [priceToStr, setPriceToStr] = useState<string>(initial.price_to === 0 ? '' : String(initial.price_to));

    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<ServiceFieldErrors>({});
    /** Every master of the chosen branches does a new service, except these. */
    const [notDoing, setNotDoing] = useState<ReadonlySet<string>>(new Set());
    /** The new service whose masters were not saved with it. */
    const [withoutMasters, setWithoutMasters] = useState<string | null>(null);

    const branchIds = form.branch_ids ?? [];
    // The only branch is not a choice.
    const asksBranches = !(branches.length === 1 && branchIds.length === 1 && branchIds[0] === branches[0].id);
    const mastersHere = isEdit ? [] : masters.filter((master) => branchIds.includes(master.branch_id));
    const extraOpen = Boolean(initial.name_ky || initial.name_en || initial.specialty || (initial.audience ?? 'all') !== 'all');

    function changeBranches(ids: string[], on: boolean) {
        setFieldErrors((errors) => ({ ...errors, branches: undefined }));
        setForm((f) => {
            const kept = (f.branch_ids ?? []).filter((id) => !ids.includes(id));
            return { ...f, branch_ids: on ? [...kept, ...ids] : kept };
        });
    }

    async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const element = e.currentTarget;
        setErr(null);
        setFieldErrors({});

        const validationErrors: ServiceFieldErrors = {};
        const nameRu = form.name_ru.trim();
        const nameKy = form.name_ky?.trim() ?? '';
        const nameEn = form.name_en?.trim() ?? '';
        const durationMin = form.duration_min.trim();
        const duration = Number(durationMin);
        const priceFromRaw = priceFromStr.trim();
        const priceToRaw = priceToStr.trim();
        const priceFromNum = priceFromRaw === '' ? 0 : Number(priceFromRaw);
        const priceToNum = priceToRaw === '' ? 0 : Number(priceToRaw);

        if (!nameRu) {
            validationErrors.nameRu = t('services.form.error.nameRequired', 'Название обязательно');
        } else if (!validateName(nameRu).valid) {
            validationErrors.nameRu = t('services.form.error.nameRuInvalid', 'Введите от 2 до 100 символов');
        }

        if (nameKy && !validateName(nameKy, false).valid) {
            validationErrors.nameKy = t('services.form.error.nameKyInvalid', 'Введите от 2 до 100 символов');
        }

        if (nameEn && !validateName(nameEn, false).valid) {
            validationErrors.nameEn = t('services.form.error.nameEnInvalid', 'Введите от 2 до 100 символов');
        }

        if (!Number.isInteger(duration) || duration < 1) {
            validationErrors.duration = t('services.form.error.durationInvalid', 'Укажите целое число не менее 1 минуты');
        }

        if (!Number.isFinite(priceFromNum) || priceFromNum < 0) {
            validationErrors.priceFrom = t('services.form.error.priceInvalid', 'Цена не может быть отрицательной');
        }

        if (!Number.isFinite(priceToNum) || priceToNum < 0) {
            validationErrors.priceTo = t('services.form.error.priceInvalid', 'Цена не может быть отрицательной');
        }

        if (!validationErrors.priceFrom && !validationErrors.priceTo && priceFromNum > 0 && priceToNum > 0 && priceFromNum > priceToNum) {
            validationErrors.priceTo = t('services.form.error.priceRangeInvalid', 'Минимальная цена не может быть больше максимальной');
        }

        if ((form.branch_ids ?? []).length === 0) {
            validationErrors.branches = t('services.form.error.branchRequired', 'Выберите хотя бы один филиал');
        }

        if (Object.keys(validationErrors).length > 0) {
            setFieldErrors(validationErrors);
            setErr(t('services.form.error.fixFields', 'Проверьте выделенные поля'));
            focusFirstProblem(element);
            return;
        }

        setSaving(true);
        try {
            const url = isEdit
                ? `${apiBase}/${encodeURIComponent(form.id!)}/update`
                : `${apiBase}/create`;

            // готовим тело запроса:
            // - create: шлём branch_ids: string[]
            // - edit:   шлём branch_ids: string[] (теперь тоже множественный выбор)
            const payload = {
                name_ru: nameRu,
                name_ky: nameKy || null,
                name_en: nameEn || null,
                duration_min: duration,
                // One filled field is the price: the base keeps a range, and «500 – 0» is refused there.
                price_from: priceFromNum || priceToNum,
                price_to: priceToNum || priceFromNum,
                active: !!form.active,
                // A salon for one side: its services follow it, the stored value is kept as it is.
                ...(businessAudience === 'all' ? { audience: form.audience ?? 'all' } : {}),
                // The masters ranking counts the specialty; one value for the whole group.
                specialty: form.specialty ?? null,
                ...(isEdit ? { service_id: form.id } : {}),
                branch_ids: branchIds,
                ...(mastersHere.length > 0 ? { staff_ids: mastersHere.map(({ id }) => id).filter((id) => !notDoing.has(id)) } : {}),
            };

            const res = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const j = await res.json().catch(() => ({ ok: false, error: 'NON_JSON_RESPONSE' }));
            if (!res.ok || !j.ok) {
                // Используем message, если есть, иначе error
                setErr(j.message ?? j.error ?? `HTTP_${res.status}`);
                return;
            }
            if (!isEdit && j.data?.masters_linked === null && j.data.ids?.[0]) {
                setWithoutMasters(j.data.ids[0]);
                pagesChanged();
                return;
            }
            // A new service: the list shows the next launch step (LaunchNextStepNotice).
            r.push(isEdit ? '/dashboard/services' : '/dashboard/services?saved=1');
            pagesChanged();
        } catch (e: unknown) {
            setErr(e instanceof Error ? e.message : String(e));
        } finally {
            setSaving(false);
        }
    }

    if (withoutMasters) {
        return (
            <AlertBanner
                variant="warning"
                message={t('services.form.mastersNotSaved')}
                action={<Link href={`/dashboard/services/${withoutMasters}#performers`} className={buttonStyles({ size: 'sm' })}>{t('services.form.mastersOpen')}</Link>}
            />
        );
    }

    return (
        <form noValidate onSubmit={onSubmit} className="space-y-6">
            <Input
                label={t('services.form.nameRu', 'Название')}
                value={form.name_ru}
                onChange={(e) => {
                    setForm((f) => ({ ...f, name_ru: e.target.value }));
                    setFieldErrors((errors) => ({ ...errors, nameRu: undefined }));
                }}
                required
                error={fieldErrors.nameRu}
                placeholder={t('services.form.nameRuPlaceholder', 'Например: Стрижка')}
            />

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Input
                    label={t('services.form.duration', 'Длительность, мин')}
                    containerClassName="col-span-2 sm:col-span-1"
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    value={form.duration_min}
                    onChange={(e) => {
                        const value = e.target.value.replace(/^0+(?=\d)/, '');
                        setForm((f) => ({
                            ...f,
                            duration_min: value,
                        }));
                        setFieldErrors((errors) => ({ ...errors, duration: undefined }));
                    }}
                    required
                    error={fieldErrors.duration}
                />
                <Input
                    label={t('services.form.priceFrom', 'Цена, сом')}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={priceFromStr}
                    onChange={(e) => {
                        const val = e.target.value;
                        setPriceFromStr(val);
                        // Обновляем form для совместимости
                        setForm((f) => ({ ...f, price_from: val === '' ? 0 : Number(val) || 0 }));
                        setFieldErrors((errors) => ({ ...errors, priceFrom: undefined, priceTo: undefined }));
                    }}
                    error={fieldErrors.priceFrom}
                />
                <Input
                    label={t('services.form.priceTo', 'До, сом')}
                    helperText={t('services.form.priceToHint')}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={priceToStr}
                    onChange={(e) => {
                        const val = e.target.value;
                        setPriceToStr(val);
                        // Обновляем form для совместимости
                        setForm((f) => ({ ...f, price_to: val === '' ? 0 : Number(val) || 0 }));
                        setFieldErrors((errors) => ({ ...errors, priceFrom: undefined, priceTo: undefined }));
                    }}
                    error={fieldErrors.priceTo}
                />
            </div>

            {asksBranches ? (
                branches.length > 0 ? (
                    <TickList
                        label={t('services.form.branches', 'Филиалы')}
                        items={branches.map(({ id, name }) => ({ id, title: name }))}
                        ticked={new Set(branchIds)}
                        change={changeBranches}
                        error={fieldErrors.branches}
                        disabled={saving}
                    />
                ) : <p className="text-sm text-[var(--text-muted)]">{t('services.form.noBranches', 'Нет активных филиалов')}</p>
            ) : null}

            {mastersHere.length > 0 ? (
                <TickList
                    label={t('services.masters.title', 'Кто делает эту услугу')}
                    hint={t('services.form.mastersHint')}
                    items={mastersHere.map((master) => ({
                        id: master.id,
                        title: master.name,
                        note: branchIds.length > 1 ? branches.find(({ id }) => id === master.branch_id)?.name : null,
                    }))}
                    ticked={new Set(mastersHere.map(({ id }) => id).filter((id) => !notDoing.has(id)))}
                    change={(ids, on) => setNotDoing((current) => new Set(on ? [...current].filter((id) => !ids.includes(id)) : [...current, ...ids]))}
                    disabled={saving}
                    testId="service-new-masters"
                />
            ) : null}

            <details open={extraOpen} className="group rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                    <span>
                        <span className="block font-semibold text-[var(--text-primary)]">{t('services.form.more')}</span>
                        <span className="type-caption block text-[var(--text-secondary)]">{t('services.form.moreHint')}</span>
                    </span>
                    <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                </summary>
                <div className="space-y-4 border-t border-[var(--border-subtle)] p-4">
                    <Input
                        label={t('services.form.nameKy', 'Название (кыргызский)')}
                        value={form.name_ky || ''}
                        onChange={(e) => {
                            setForm((f) => ({ ...f, name_ky: e.target.value || null }));
                            setFieldErrors((errors) => ({ ...errors, nameKy: undefined }));
                        }}
                        error={fieldErrors.nameKy}
                        placeholder={t('services.form.nameKyPlaceholder')}
                    />
                    <Input
                        label={t('services.form.nameEn', 'Название (английский)')}
                        value={form.name_en || ''}
                        onChange={(e) => {
                            setForm((f) => ({ ...f, name_en: e.target.value || null }));
                            setFieldErrors((errors) => ({ ...errors, nameEn: undefined }));
                        }}
                        error={fieldErrors.nameEn}
                        placeholder={t('services.form.nameEnPlaceholder')}
                    />
                    {businessAudience === 'all' ? (
                        <Select
                            label={t('services.form.audience')}
                            value={form.audience ?? 'all'}
                            onChange={(e) => setForm((f) => ({ ...f, audience: e.target.value as BusinessAudience }))}
                            helperText={t('services.form.audienceHint')}
                            data-testid="service-audience"
                        >
                            {BUSINESS_AUDIENCES.map((value) => (
                                <option key={value} value={value}>{t(AUDIENCE_OPTION_KEYS[value])}</option>
                            ))}
                        </Select>
                    ) : (
                        <div className="space-y-1" data-testid="service-audience-inherited">
                            <p className="text-sm font-medium text-[var(--text-secondary)]">{t('services.form.audience')}</p>
                            <p className="type-body text-[var(--text-secondary)]">
                                {t(businessAudience === 'women' ? 'services.form.audienceInherited.women' : 'services.form.audienceInherited.men')}
                            </p>
                        </div>
                    )}
                    <Select
                        label={t('ratings.service.specialty', 'Специальность для рейтинга мастеров')}
                        value={form.specialty ?? ''}
                        onChange={(e) => {
                            const value = e.target.value;
                            setForm((f) => ({ ...f, specialty: isSpecialtySlug(value) ? value : null }));
                        }}
                        helperText={t('ratings.service.specialtyHint', 'По ней мастер попадает в рейтинг лучших мастеров. Одно значение для всех филиалов услуги.')}
                        data-testid="service-specialty"
                    >
                        <option value="">{t('ratings.service.specialtyNone', 'Не указана')}</option>
                        {SPECIALTY_SLUGS.map((slug) => (
                            <option key={slug} value={slug}>{t(`ratings.specialty.${slug}`, slug)}</option>
                        ))}
                    </Select>
                </div>
            </details>

            {isEdit ? (
                <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] p-4 text-sm font-medium text-[var(--text-secondary)]">
                    <input
                        type="checkbox"
                        checked={!!form.active}
                        onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                        className="h-5 w-5 rounded border-[var(--border-default)]"
                    />
                    {t('services.form.activeLabel', 'Активна (доступна для записи)')}
                </label>
            ) : null}

            {/* Next to the button: on a phone the top of the form is off the screen when it is pressed. */}
            {err ? <AlertBanner variant="danger" message={err} compact /> : null}
            <Button type="submit" disabled={saving} isLoading={saving}>
                {saving ? t('services.form.saving', 'Сохраняем…') : t('services.form.save', 'Сохранить')}
            </Button>
        </form>
    );
}
