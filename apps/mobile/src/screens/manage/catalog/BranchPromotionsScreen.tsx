import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { DateField } from '../../../components/ui/DateTimeFields';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField, { FieldGroup, FieldRow } from '../../../components/ui/FormField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import { RadioRow, SwitchRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { translatePlural, useLanguage } from '../../../i18n';
import { getMobileApiUrl } from '../../../lib/apiUrl';
import type { RootStackParamList } from '../../../navigation/types';
import { formatYmd } from '../../../utils/format';
import { catalogApi, catalogKeys, type Promotion } from './catalogApi';
import { usePlanErrorPrompt, usePlanFeatureGate } from '../billing/planErrors';
import { ItemCard, QueryState, StatusPill, ui } from './catalogUi';
import {
    buildPromotionPayload,
    changePromotionType,
    hasDiscount,
    isPromotionFormDirty,
    newPromotionForm,
    promotionActionErrorText,
    promotionFormFrom,
    promotionParamsText,
    promotionSaveErrorKey,
    promotionTypeLabel,
    PROMOTION_TYPES,
    validatePromotionForm,
    type PromotionFormErrors,
    type PromotionFormState,
} from './promotions';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageBranchPromotions'>;

/** Client screens that show promotions (salon page, promotions page, «Проверка»): refreshed after a change (P16). */
const CLIENT_PROMOTION_KEYS = [['business-page'], ['booking-promotions']] as const;

/** The website's BranchPromotionsPanel (/dashboard/branches/[id]): list, create, edit, switch, delete. */
export default function BranchPromotionsScreen({ route, navigation }: Props) {
    const { bizId, branchId, bizSlug, branchName } = route.params;
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [editing, setEditing] = useState<{ id: string | null; form: PromotionFormState } | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    // The open form reports whether it has unsaved changes (the discard question on back, P18).
    const dirtyRef = useRef(false);
    const key = catalogKeys.promotions(bizId, branchId);
    const query = useQuery({ queryKey: key, queryFn: () => catalogApi.promotions(bizId, branchId) });
    // Promotions need the «Студия» plan: say so before the form, not after it.
    const planGate = usePlanFeatureGate({ bizId });
    // R8: turning a promotion on is refused on a plan without promotions (403) — the same dialog.
    const showPlanError = usePlanErrorPrompt({ bizId });
    const refresh = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: key }),
            ...CLIENT_PROMOTION_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey: [...queryKey] })),
        ]);
    };

    /** Leaves the form; with unsaved changes only after «Не сохранять». */
    const closeForm = useCallback(async () => {
        if (dirtyRef.current) {
            const discard = await confirm({
                title: t('catalog.branches.promotions.discard.title'),
                message: t('catalog.branches.promotions.discard.message'),
                confirmLabel: t('catalog.branches.promotions.discard.action'),
                cancelLabel: t('catalog.branches.promotions.discard.keep'),
                variant: 'danger',
            });
            if (!discard) return;
        }
        dirtyRef.current = false;
        setEditing(null);
    }, [confirm, t]);

    // Back (hardware, gesture or header) while the form is open closes the form, not the screen.
    useEffect(() => navigation.addListener('beforeRemove', (event) => {
        if (!editing) return;
        event.preventDefault();
        void closeForm();
    }), [navigation, editing, closeForm]);

    const toggleActive = async (promotion: Promotion) => {
        if (!promotion.is_active && planGate('promotions')) return;
        if (promotion.is_active) {
            const accepted = await confirm({
                title: t('catalog.branches.promotions.deactivate.title'),
                message: t('promotion.changeWarning'),
                confirmLabel: t('catalog.branches.promotions.deactivate'),
                cancelLabel: t('catalog.common.cancel'),
            });
            if (!accepted) return;
        }
        setBusyId(promotion.id);
        try {
            await catalogApi.updatePromotion(bizId, branchId, promotion.id, { is_active: !promotion.is_active });
            await refresh();
        } catch (error) {
            if (showPlanError(error)) return;
            showToast(promotionActionErrorText(error, t('catalog.branches.promotions.error.update'), t), 'error');
        } finally {
            setBusyId(null);
        }
    };

    const remove = async (promotion: Promotion) => {
        const promised = promotion.promised_bookings;
        const accepted = await confirm({
            title: t('catalog.branches.promotions.delete.title'),
            message: [
                t('catalog.branches.promotions.delete.confirm'),
                ...(promised === undefined || promised === 0 ? [] : [t('catalog.branches.promotions.delete.promised')]),
                ...(promised ? [t('catalog.branches.promotions.delete.promisedCount', { count: promised })] : []),
                t('promotion.changeWarning'),
            ].join(' '),
            confirmLabel: t('catalog.branches.promotions.delete.action'),
            cancelLabel: t('catalog.common.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;
        setBusyId(promotion.id);
        try {
            const archived = await catalogApi.deletePromotion(bizId, branchId, promotion.id);
            showToast(t(archived ? 'catalog.branches.promotions.delete.archived' : 'catalog.branches.promotions.delete.success'), 'success');
            await refresh();
        } catch (error) {
            showToast(promotionActionErrorText(error, t('catalog.branches.promotions.error.delete'), t), 'error');
        } finally {
            setBusyId(null);
        }
    };

    if (editing) {
        return (
            <PromotionForm
                bizId={bizId}
                branchId={branchId}
                promotionId={editing.id}
                initial={editing.form}
                onDirtyChange={(dirty) => { dirtyRef.current = dirty; }}
                onCancel={() => void closeForm()}
                onSaved={async () => {
                    dirtyRef.current = false;
                    setEditing(null);
                    await refresh();
                }}
            />
        );
    }

    const startCreate = () => {
        if (!planGate('promotions')) setEditing({ id: null, form: newPromotionForm() });
    };

    return (
        <QueryState isLoading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}>
            {() => (
                <Screen
                    refreshing={query.isRefetching}
                    onRefresh={() => void query.refetch()}
                    testID="manage-branch-promotions-screen"
                >
                    {/* The header says "Акции филиала": one muted line names the branch. */}
                    {branchName ? <ScreenIntro>{branchName}</ScreenIntro> : null}
                    <Button
                        title={t('catalog.branches.promotions.add')}
                        onPress={startCreate}
                        leadingIcon={<Ionicons name="add" size={18} color={colors.accent.onFill} />}
                        fullWidth
                        testID="promotion-add"
                    />
                    {bizSlug ? (
                        <ListGroup>
                            <ListRow
                                icon="eye-outline"
                                iconTone="info"
                                title={t('catalog.branches.promotions.viewAsClient')}
                                onPress={() => void Linking.openURL(`${getMobileApiUrl()}/b/${encodeURIComponent(bizSlug)}/promotions`)}
                                trailing={<Ionicons name="open-outline" size={16} color={colors.text.tertiary} />}
                                chevron={false}
                            />
                        </ListGroup>
                    ) : null}

                    {query.data!.length === 0 ? (
                        <EmptyState
                            icon="gift-outline"
                            title={t('catalog.branches.promotions.emptyTitle')}
                            message={t('catalog.branches.promotions.emptyDescription')}
                            action={<Button title={t('catalog.branches.promotions.emptyAction')} onPress={startCreate} variant="outline" fullWidth />}
                        />
                    ) : (
                        <View style={ui.list}>
                            {query.data!.map((promotion) => {
                                const typeKey = promotionTypeLabel(promotion.promotion_type);
                                const paramsText = promotionParamsText(promotion, t);
                                const busy = busyId === promotion.id;
                                const meta = [
                                    promotion.valid_from || promotion.valid_to
                                        ? t('catalog.branches.promotions.validPeriod', {
                                            from: promotion.valid_from ? formatYmd(promotion.valid_from, t.locale) : t('catalog.branches.promotions.validPeriod.from'),
                                            to: promotion.valid_to ? formatYmd(promotion.valid_to, t.locale) : t('catalog.branches.promotions.validPeriod.to'),
                                        })
                                        : null,
                                    typeof promotion.usage_count === 'number'
                                        ? translatePlural(t, 'catalog.branches.promotions.usageCount', promotion.usage_count)
                                        : null,
                                ].filter(Boolean).join(' · ');
                                return (
                                    <ItemCard
                                        key={promotion.id}
                                        dimmed={!promotion.is_active}
                                        testID={`promotion-${promotion.id}`}
                                        actions={(
                                            <>
                                                <Button
                                                    title={t(promotion.is_active ? 'catalog.branches.promotions.deactivate' : 'catalog.branches.promotions.activate')}
                                                    onPress={() => void toggleActive(promotion)}
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={!!busyId}
                                                    loading={busy}
                                                    testID={`promotion-toggle-${promotion.id}`}
                                                />
                                                <Button
                                                    title={t('catalog.branches.promotions.delete')}
                                                    onPress={() => void remove(promotion)}
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={!!busyId}
                                                    textStyle={ui.dangerText}
                                                    leadingIcon={<Ionicons name="trash-outline" size={16} color={colors.tone.danger.fg} />}
                                                    accessibilityLabel={t('catalog.app.deleteItem', { name: promotion.title_ru })}
                                                    testID={`promotion-delete-${promotion.id}`}
                                                />
                                            </>
                                        )}
                                    >
                                        <ListRow
                                            icon="gift-outline"
                                            iconTone="warning"
                                            title={promotion.title_ru}
                                            subtitle={[typeKey ? t(typeKey) : null, paramsText].filter(Boolean).join(' · ')}
                                            numberOfLines={2}
                                            trailing={(
                                                <StatusPill
                                                    active={promotion.is_active}
                                                    label={t(promotion.is_active ? 'catalog.branches.promotions.status.active' : 'catalog.branches.promotions.status.inactive')}
                                                />
                                            )}
                                            onPress={() => setEditing({ id: promotion.id, form: promotionFormFrom(promotion) })}
                                            disabled={!!busyId}
                                            accessibilityHint={t('catalog.app.editItem', { name: promotion.title_ru })}
                                        />
                                        {meta ? (
                                            <View style={ui.itemMeta}>
                                                <Ionicons name="calendar-outline" size={14} color={colors.text.tertiary} />
                                                <Text style={ui.itemMetaText}>{meta}</Text>
                                            </View>
                                        ) : null}
                                    </ItemCard>
                                );
                            })}
                        </View>
                    )}
                </Screen>
            )}
        </QueryState>
    );
}

function PromotionForm({ bizId, branchId, promotionId, initial, onDirtyChange, onCancel, onSaved }: {
    bizId: string;
    branchId: string;
    promotionId: string | null;
    initial: PromotionFormState;
    onDirtyChange: (dirty: boolean) => void;
    onCancel: () => void;
    onSaved: () => Promise<void>;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const [form, setForm] = useState(initial);
    const [saving, setSaving] = useState(false);
    // Inline errors appear after the first «Сохранить» and then follow the typing (R10).
    const [showErrors, setShowErrors] = useState(false);
    // Promotions need the Studio plan or higher (403 plan_feature_required).
    const showPlanError = usePlanErrorPrompt({ bizId });
    const update = (patch: Partial<PromotionFormState>) => setForm((current) => ({ ...current, ...patch }));
    const errors: PromotionFormErrors = showErrors ? validatePromotionForm(form) : {};
    const errorText = (field: keyof PromotionFormErrors) => (errors[field] ? t(errors[field]!) : undefined);

    useEffect(() => {
        onDirtyChange(isPromotionFormDirty(initial, form));
    }, [initial, form, onDirtyChange]);

    const save = async () => {
        setShowErrors(true);
        if (Object.keys(validatePromotionForm(form)).length > 0) return;
        setSaving(true);
        try {
            const payload = buildPromotionPayload(form);
            if (promotionId) await catalogApi.updatePromotion(bizId, branchId, promotionId, payload);
            else await catalogApi.createPromotion(bizId, branchId, payload);
            showToast(t(promotionId ? 'catalog.branches.promotions.save.success' : 'catalog.branches.promotions.create.success'), 'success');
            await onSaved();
        } catch (error) {
            if (showPlanError(error)) return;
            showToast(t(promotionSaveErrorKey(error)), 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Screen
            keyboard
            testID="promotion-form"
            footer={(
                <ActionBar
                    secondary={{ title: t('catalog.branches.promotions.cancel'), onPress: onCancel, disabled: saving, testID: 'promotion-cancel' }}
                    primary={{
                        title: t(promotionId ? 'catalog.branches.promotions.save' : 'catalog.branches.promotions.create'),
                        onPress: () => void save(),
                        loading: saving,
                        testID: 'promotion-save',
                    }}
                />
            )}
        >
            {/* The header stays "Акции филиала"; this line says which form is open. */}
            <ScreenIntro>{t(promotionId ? 'catalog.branches.promotions.edit.title' : 'catalog.branches.promotions.create.title')}</ScreenIntro>
            {promotionId ? <FeedbackBanner variant="info" message={t('promotion.changeWarning')} compact /> : null}

            <FieldGroup title={t('catalog.app.group.promotionType')}>
                <Card variant="plain" padding="md" style={[ui.group, styles.types]} accessibilityRole="radiogroup">
                    {PROMOTION_TYPES.map((type) => (
                        <RadioRow
                            key={type.value}
                            label={t(type.label)}
                            hint={t(type.description)}
                            selected={form.promotion_type === type.value}
                            onSelect={() => setForm((current) => changePromotionType(current, type.value))}
                            testID={`promotion-type-${type.value}`}
                        />
                    ))}
                    {errors.promotion_type ? (
                        <Text style={styles.error} accessibilityRole="alert" testID="promotion-type-error">{errorText('promotion_type')}</Text>
                    ) : null}
                </Card>
            </FieldGroup>

            <FieldGroup title={t('catalog.app.group.promotionTerms')}>
                {form.promotion_type === 'free_after_n_visits' ? (
                    <FormField
                        label={t('catalog.branches.promotions.visitCount.label')}
                        required
                        value={form.visit_count}
                        onChangeText={(value) => update({ visit_count: value.replace(/\D/g, '') })}
                        keyboardType="number-pad"
                        maxLength={4}
                        placeholder="7"
                        hint={t('catalog.branches.promotions.visitCount.help')}
                        error={errorText('visit_count')}
                        testID="promotion-visit-count"
                    />
                ) : null}
                {form.promotion_type && hasDiscount(form.promotion_type) ? (
                    <FormField
                        label={t('catalog.branches.promotions.discountPercent.label')}
                        required
                        value={form.discount_percent}
                        onChangeText={(value) => update({ discount_percent: value.replace(/\D/g, '') })}
                        keyboardType="number-pad"
                        maxLength={3}
                        suffix="%"
                        placeholder="10"
                        hint={t('catalog.branches.promotions.discountPercent.help')}
                        error={errorText('discount_percent')}
                        testID="promotion-discount"
                    />
                ) : null}
            </FieldGroup>

            <FieldGroup title={t('catalog.app.group.promotionTexts')} caption={t('catalog.branches.promotions.translations.hint')}>
                <FormField
                    label={t('catalog.branches.promotions.titleRu.label')}
                    value={form.title_ru}
                    onChangeText={(title_ru) => update({ title_ru })}
                    placeholder={t('catalog.branches.promotions.titleRu.placeholder')}
                    hint={t('catalog.branches.promotions.titleRu.hint')}
                    testID="promotion-title"
                />
                <FormField
                    label={t('catalog.branches.promotions.titleKy.label')}
                    value={form.title_ky}
                    onChangeText={(title_ky) => update({ title_ky })}
                    testID="promotion-title-ky"
                />
                <FormField
                    label={t('catalog.branches.promotions.titleEn.label')}
                    value={form.title_en}
                    onChangeText={(title_en) => update({ title_en })}
                    testID="promotion-title-en"
                />
                <FormField
                    label={t('catalog.branches.promotions.descriptionRu.label')}
                    value={form.description_ru}
                    onChangeText={(description_ru) => update({ description_ru })}
                    multiline
                    testID="promotion-description"
                />
                <FormField
                    label={t('catalog.branches.promotions.descriptionKy.label')}
                    value={form.description_ky}
                    onChangeText={(description_ky) => update({ description_ky })}
                    multiline
                    testID="promotion-description-ky"
                />
                <FormField
                    label={t('catalog.branches.promotions.descriptionEn.label')}
                    value={form.description_en}
                    onChangeText={(description_en) => update({ description_en })}
                    multiline
                    testID="promotion-description-en"
                />
            </FieldGroup>

            <FieldGroup title={t('catalog.app.group.period')} caption={t('catalog.app.optional')}>
                <FieldRow>
                    <DateField
                        label={t('ui.dateRange.from')}
                        value={form.valid_from.trim()}
                        onChange={(valid_from) => update({ valid_from })}
                        maxDate={form.valid_to.trim() || undefined}
                        clearable
                        weekday={false}
                        error={errorText('valid_from')}
                        testID="promotion-valid-from"
                    />
                    <DateField
                        label={t('ui.dateRange.to')}
                        value={form.valid_to.trim()}
                        onChange={(valid_to) => update({ valid_to })}
                        minDate={form.valid_from.trim() || undefined}
                        clearable
                        weekday={false}
                        error={errorText('valid_to')}
                        testID="promotion-valid-to"
                    />
                </FieldRow>
            </FieldGroup>

            <Card variant="plain" padding="md" style={ui.group}>
                <SwitchRow
                    label={t('catalog.branches.promotions.isActive.label')}
                    value={form.is_active}
                    onChange={(is_active) => update({ is_active })}
                    testID="promotion-active"
                />
            </Card>
        </Screen>
    );
}

const styles = StyleSheet.create({
    types: { marginBottom: space.lg },
    error: { ...typeScale.caption, color: colors.tone.danger.fg, marginTop: space.xs },
});
