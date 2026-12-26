import { useRef, useState } from 'react';
import { Text, type TextInput } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BUSINESS_AUDIENCES, type BusinessAudience } from '@shared-client/audience';
import { SPECIALTY_SLUGS } from '@shared-client/rankings';
import type { ServiceReturnReminder } from '@shared-client/returnReminders';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import ActionBar from '../../../components/ui/ActionBar';
import Card from '../../../components/ui/Card';
import ChipGroup from '../../../components/ui/ChipGroup';
import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Fold from '../../../components/ui/Fold';
import FormField, { FieldGroup, FieldRow } from '../../../components/ui/FormField';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { RadioRow, SwitchRow } from '../../../components/ui/SelectionRow';
import TickList from '../../../components/ui/TickList';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { supabase } from '../../../lib/supabase';
import type { RootStackParamList } from '../../../navigation/types';
import { useLaunchGuide } from '../overview/launchNav';
import { AddBranchFirst } from './AddBranchFirst';
import { catalogApi, catalogKeys, type CatalogBranch } from './catalogApi';
import { catalogErrorText } from './catalogErrors';
import { QueryState, ui } from './catalogUi';
import { ServiceMastersSection } from './ServiceMastersSection';
import {
    draftFromReturnReminder,
    returnReminderFromDraft,
    sameReturnReminder,
    ServiceReturnReminderField,
    type ReturnReminderDraft,
} from './ServiceReturnReminderField';
import {
    retryReturnRemindersRead,
    returnReminderApi,
    returnReminderKeys,
    serviceReturnReminderFrom,
} from '../../returnReminder/returnReminderApi';
import {
    buildServicePayload,
    newServiceForm,
    normalizeDurationInput,
    serviceFormFrom,
    validateServiceForm,
    type ServiceField,
    type ServiceFieldErrors,
    type ServiceFormState,
} from './serviceForm';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageServiceEdit'>;
type Master = { id: string; full_name: string; branch_id: string };
const NO_MASTERS: Master[] = [];

/** The website's /dashboard/services/new and /dashboard/services/[id]. */
export default function ServiceEditScreen({ navigation, route }: Props) {
    const { bizId, serviceId } = route.params;
    const guide = useLaunchGuide(navigation, route.params);
    // A new service needs only the branches; the list's read has them.
    const query = useQuery({
        queryKey: serviceId ? catalogKeys.service(bizId, serviceId) : catalogKeys.services(bizId, ''),
        queryFn: async () => serviceId
            ? catalogApi.service(bizId, serviceId)
            : catalogApi.services(bizId, ''),
    });
    // Who can do a new service.
    const masters = useQuery({
        queryKey: [...catalogKeys.services(bizId, ''), 'masters'],
        queryFn: async (): Promise<Master[]> => {
            const { data, error } = await supabase.from('staff').select('id,full_name,branch_id').eq('biz_id', bizId).eq('is_active', true).order('full_name');
            if (error) throw error;
            return data ?? [];
        },
        enabled: !serviceId,
        staleTime: 0,
    });
    if (!serviceId && masters.data === undefined) return <QueryState query={masters} skeleton="form">{() => null}</QueryState>;

    return (
        <QueryState query={query} skeleton="form">
            {(data) => {
                const isEdit = 'service' in data;
                if (!isEdit && data.branches.length === 0) {
                    return (
                        <Screen testID="manage-service-no-branch">
                            <AddBranchFirst onAdd={() => navigation.navigate('ManageBranchEdit', { bizId, bizName: route.params.bizName, tz: route.params.tz })} />
                        </Screen>
                    );
                }
                return (
                    <ServiceEditor
                        key={isEdit ? data.service.id : 'new'}
                        bizId={bizId}
                        serviceId={isEdit ? data.service.id : undefined}
                        serviceBranchId={isEdit ? data.service.branch_id : undefined}
                        branches={data.branches}
                        masters={isEdit ? NO_MASTERS : masters.data ?? NO_MASTERS}
                        businessAudience={data.businessAudience}
                        initialReturnReminder={isEdit ? serviceReturnReminderFrom(data.service.return_reminder) : null}
                        initial={isEdit ? serviceFormFrom(data) : newServiceForm(data.branches)}
                        onDone={() => {
                            navigation.goBack();
                            void guide();
                        }}
                        // The service is there: its own form takes this one's place, with the masters below it.
                        onSetMasters={(id) => navigation.replace('ManageServiceEdit', { ...route.params, serviceId: id })}
                    />
                );
            }}
        </QueryState>
    );
}

/** The «Не указана» chip of the specialty. */
const NO_SPECIALTY = 'none';

const AUDIENCE_OPTION_KEYS: Record<BusinessAudience, MobileI18nKey> = {
    women: 'audience.option.women',
    men: 'audience.option.men',
    all: 'audience.option.all',
};

/**
 * A service. A new one is asked its name, time and price and who does it; the names in other languages, the audience and the specialty are
 * folded, and it is open to clients at once.
 */
function ServiceEditor({ bizId, serviceId, serviceBranchId, branches, masters, businessAudience, initialReturnReminder, initial, onDone, onSetMasters }: {
    bizId: string;
    serviceId?: string;
    serviceBranchId?: string;
    branches: CatalogBranch[];
    /** Working masters of the business, for a new service only: an existing one has its own list below. */
    masters: Master[];
    /** Who the salon is for; missing on an older server (then the form has no audience field). */
    businessAudience?: BusinessAudience;
    /** The group's return reminder; null for a new service, with the feature off or on an older server. */
    initialReturnReminder?: ServiceReturnReminder | null;
    initial: ServiceFormState;
    onDone: () => void;
    /** A new service whose masters were not saved with it. */
    onSetMasters: (serviceId: string) => void;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [form, setForm] = useState<ServiceFormState>(initial);
    const [errors, setErrors] = useState<ServiceFieldErrors>({});
    // «Напоминание о повторном визите» (return reminders CONTRACT §5B): only on the edit screen, when the service
    // carries the field and the owner's settings answer (the probe gives «Как у бизнеса (N дн.)»).
    const returnReminderProbe = useQuery({
        queryKey: returnReminderKeys.dashboard(bizId),
        queryFn: () => returnReminderApi.dashboard(bizId),
        enabled: !!serviceId && !!initialReturnReminder,
        retry: retryReturnRemindersRead,
    });
    const showReturnReminder = !!serviceId && !!initialReturnReminder && !!returnReminderProbe.data;
    const [returnReminder, setReturnReminder] = useState<ReturnReminderDraft | null>(
        () => (initialReturnReminder ? draftFromReturnReminder(initialReturnReminder) : null),
    );
    const [returnReminderError, setReturnReminderError] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    /** Every master of the chosen branches does a new service, except these. */
    const [notDoing, setNotDoing] = useState<ReadonlySet<string>>(new Set());
    const [withoutMasters, setWithoutMasters] = useState<string | null>(null);
    const nameInput = useRef<TextInput>(null);
    const durationInput = useRef<TextInput>(null);
    const priceFromInput = useRef<TextInput>(null);
    const priceToInput = useRef<TextInput>(null);
    // The only branch is not a choice.
    const asksBranches = !(branches.length === 1 && form.branch_ids.length === 1 && form.branch_ids[0] === branches[0].id);
    const mastersHere = masters.filter((master) => form.branch_ids.includes(master.branch_id));
    const doing = mastersHere.map(({ id }) => id).filter((id) => !notDoing.has(id));

    const update = (patch: Partial<ServiceFormState>, ...cleared: ServiceField[]) => {
        setForm((current) => ({ ...current, ...patch }));
        setFormError(null);
        if (cleared.length) setErrors((current) => {
            const next = { ...current };
            for (const field of cleared) delete next[field];
            return next;
        });
    };

    const save = async () => {
        setFormError(null);
        const found = validateServiceForm(form, t);
        setErrors(found);
        const reminder = showReturnReminder && returnReminder ? returnReminderFromDraft(returnReminder, t) : null;
        setReturnReminderError(reminder && 'error' in reminder ? reminder.error : null);
        if (Object.keys(found).length > 0 || (reminder && 'error' in reminder)) {
            setFormError(t('catalog.services.form.error.fixFields'));
            (found.nameRu ? nameInput : found.duration ? durationInput : found.priceFrom ? priceFromInput : found.priceTo ? priceToInput : null)?.current?.focus();
            return;
        }
        setSaving(true);
        try {
            const payload = buildServicePayload(form, serviceId, businessAudience);
            const made = serviceId
                ? (await catalogApi.updateService(bizId, serviceId, payload), null)
                : await catalogApi.createService(bizId, mastersHere.length > 0 ? { ...payload, staff_ids: doing } : payload);
            // Its own request after the service is saved; a failure keeps the service and says so.
            if (serviceId && reminder && 'value' in reminder && initialReturnReminder
                && !sameReturnReminder(reminder.value, initialReturnReminder)) {
                try {
                    await returnReminderApi.saveService(bizId, serviceId, reminder.value);
                } catch {
                    showToast(t('returnReminders.service.saveError'), 'error');
                }
            }
            await queryClient.invalidateQueries({ queryKey: catalogKeys.all(bizId) });
            if (made?.masters_linked === null && made.ids?.[0]) {
                setWithoutMasters(made.ids[0]);
                return;
            }
            showToast(t('catalog.app.saved'), 'success');
            onDone();
        } catch (error) {
            setFormError(catalogErrorText(error, t('catalog.app.saveError'), t));
        } finally {
            setSaving(false);
        }
    };

    if (withoutMasters) {
        return (
            <Screen testID="service-without-masters">
                <FeedbackBanner variant="warning" message={t('catalog.services.form.mastersNotSaved')} />
                <Button title={t('catalog.services.form.mastersOpen')} onPress={() => onSetMasters(withoutMasters)} fullWidth testID="service-set-masters" />
            </Screen>
        );
    }

    return (
        <Screen
            keyboard
            testID="manage-service-edit-screen"
            footer={(
                <ActionBar
                    primary={{
                        title: saving ? t('catalog.services.form.saving') : t('catalog.services.form.save'),
                        onPress: () => void save(),
                        loading: saving,
                        testID: 'service-save',
                    }}
                >
                    {formError ? <FeedbackBanner variant="danger" message={formError} compact /> : null}
                </ActionBar>
            )}
        >
            {/* The header names the screen ("Новая услуга" / "Редактирование услуги"): no second title here. */}
            <FieldGroup>
                <FormField
                    ref={nameInput}
                    label={t('catalog.services.form.nameRu')}
                    required
                    value={form.name_ru}
                    onChangeText={(name_ru) => update({ name_ru }, 'nameRu')}
                    placeholder={t('catalog.services.form.nameRuPlaceholder')}
                    error={errors.nameRu}
                    testID="service-name-ru"
                />
                <FormField
                    ref={durationInput}
                    label={t('catalog.services.form.durationLabel')}
                    required
                    suffix={t('catalog.services.form.unitMin')}
                    value={form.duration_min}
                    onChangeText={(value) => update({ duration_min: normalizeDurationInput(value) }, 'duration')}
                    keyboardType="number-pad"
                    error={errors.duration}
                    testID="service-duration"
                />
                <FieldRow>
                    <FormField
                        ref={priceFromInput}
                        label={t('catalog.services.form.priceFrom')}
                        suffix={t('catalog.services.form.unitSom')}
                        value={form.price_from}
                        onChangeText={(price_from) => update({ price_from }, 'priceFrom', 'priceTo')}
                        keyboardType="decimal-pad"
                        placeholder="0"
                        error={errors.priceFrom}
                        testID="service-price-from"
                    />
                    <FormField
                        ref={priceToInput}
                        label={t('catalog.services.form.priceTo')}
                        hint={t('catalog.services.form.priceToHint')}
                        suffix={t('catalog.services.form.unitSom')}
                        value={form.price_to}
                        onChangeText={(price_to) => update({ price_to }, 'priceFrom', 'priceTo')}
                        keyboardType="decimal-pad"
                        placeholder="0"
                        error={errors.priceTo}
                        testID="service-price-to"
                    />
                </FieldRow>
            </FieldGroup>

            {branches.length === 0 ? <Text style={ui.muted}>{t('catalog.services.form.noBranches')}</Text> : asksBranches ? (
                <TickList
                    label={t('catalog.services.form.branches')}
                    items={branches.map(({ id, name }) => ({ id, title: name }))}
                    ticked={new Set(form.branch_ids)}
                    onChange={(ids, on) => update({ branch_ids: [...form.branch_ids.filter((id) => !ids.includes(id)), ...(on ? ids : [])] }, 'branches')}
                    disabled={saving}
                    error={errors.branches}
                    testID="service-branch"
                />
            ) : null}

            {mastersHere.length > 0 ? (
                <TickList
                    label={t('catalog.services.masters.title')}
                    hint={t('catalog.services.form.mastersHint')}
                    items={mastersHere.map((master) => ({
                        id: master.id,
                        title: master.full_name,
                        note: form.branch_ids.length > 1 ? branches.find(({ id }) => id === master.branch_id)?.name : undefined,
                    }))}
                    ticked={new Set(doing)}
                    onChange={(ids, on) => setNotDoing((current) => new Set(on ? [...current].filter((id) => !ids.includes(id)) : [...current, ...ids]))}
                    disabled={saving}
                    testID="service-new-masters"
                />
            ) : null}

            <Fold
                title={t('catalog.services.form.more')}
                hint={t('catalog.services.form.moreHint')}
                startsOpen={Boolean(initial.name_ky || initial.name_en || initial.specialty || initial.audience !== 'all')}
                keepOpen={Boolean(errors.nameKy || errors.nameEn)}
                testID="service-more"
            >
                <FieldGroup>
                    <FormField
                        label={t('catalog.services.form.nameKy')}
                        value={form.name_ky}
                        onChangeText={(name_ky) => update({ name_ky }, 'nameKy')}
                        placeholder={t('catalog.services.form.nameKyPlaceholder')}
                        error={errors.nameKy}
                        testID="service-name-ky"
                    />
                    <FormField
                        label={t('catalog.services.form.nameEn')}
                        value={form.name_en}
                        onChangeText={(name_en) => update({ name_en }, 'nameEn')}
                        placeholder={t('catalog.services.form.nameEnPlaceholder')}
                        error={errors.nameEn}
                        autoCapitalize="sentences"
                        testID="service-name-en"
                    />
                </FieldGroup>
                {/* «Для кого услуга» (docs/AUDIENCE_SPLIT.md): asked only when the salon is for everyone. */}
                {businessAudience === 'all' ? (
                    <Section title={t('catalog.services.form.audience')} caption={t('catalog.services.form.audienceHint')} testID="service-audience">
                        <Card variant="plain" padding="md" style={ui.group}>
                            {BUSINESS_AUDIENCES.map((value) => (
                                <RadioRow
                                    key={value}
                                    label={t(AUDIENCE_OPTION_KEYS[value])}
                                    selected={form.audience === value}
                                    onSelect={() => update({ audience: value })}
                                    testID={`service-audience-${value}`}
                                />
                            ))}
                        </Card>
                    </Section>
                ) : businessAudience === 'women' || businessAudience === 'men' ? (
                    <Section title={t('catalog.services.form.audience')} testID="service-audience">
                        <Text style={ui.muted} testID="service-audience-inherited">
                            {t(businessAudience === 'women' ? 'catalog.services.form.audienceInherited.women' : 'catalog.services.form.audienceInherited.men')}
                        </Text>
                    </Section>
                ) : null}

                {form.specialty !== undefined ? (
                    <Section title={t('ratings.service.specialty')} caption={t('ratings.service.specialtyHint')} testID="service-specialty">
                        <ChipGroup
                            options={[
                                { key: NO_SPECIALTY, label: t('ratings.service.specialtyNone') },
                                ...SPECIALTY_SLUGS.map((key) => ({ key, label: t(`ratings.specialty.${key}`) })),
                            ]}
                            value={form.specialty ?? NO_SPECIALTY}
                            onChange={(value) => update({ specialty: value === NO_SPECIALTY ? null : value })}
                            layout="wrap"
                            accessibilityLabel={t('ratings.service.specialty')}
                            testID="service-specialty-chips"
                        />
                    </Section>
                ) : null}
            </Fold>

            {showReturnReminder && returnReminder && returnReminderProbe.data ? (
                <ServiceReturnReminderField
                    value={returnReminder}
                    onChange={(next) => {
                        setReturnReminder(next);
                        setReturnReminderError(null);
                    }}
                    businessDays={returnReminderProbe.data.settings.defaultDays}
                    error={returnReminderError}
                />
            ) : null}

            {serviceId ? (
                <Card variant="plain" padding="md" style={ui.group}>
                    <SwitchRow
                        label={t('catalog.services.form.activeTitle')}
                        value={form.active}
                        onChange={(active) => update({ active })}
                        testID="service-active"
                    />
                </Card>
            ) : null}

            {serviceId && serviceBranchId ? (
                <ServiceMastersSection bizId={bizId} serviceId={serviceId} branchId={serviceBranchId} />
            ) : null}
        </Screen>
    );
}
