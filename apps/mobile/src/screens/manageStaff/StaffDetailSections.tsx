import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Fold from '../../components/ui/Fold';
import FormField, { FieldGroup } from '../../components/ui/FormField';
import PhoneField from '../../components/ui/PhoneField';
import { KeyValueRow } from '../../components/ui/ListRow';
import { SkeletonList } from '../../components/ui/Skeleton';
import TickList from '../../components/ui/TickList';
import { colors } from '../../constants/colors';
import { space } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { catalogApi } from '../manage/catalog/catalogApi';
import { ensureCurrentBusiness } from '../manage/currentBusiness';
import { runStaffAction, transferStaff, updateStaff } from './api';
import { usePlanErrorPrompt } from '../manage/billing/planErrors';
import { staffErrorMessage } from './errors';
import ScheduleConflictList, { scheduleConflictsOf } from './ScheduleConflictList';
import { staffQueryKeys } from './queryKeys';
import { readShare, restOf, validateStaffForm, type StaffFormProblems, type StaffFormState } from './staffForm';
import type { StaffService } from './types';
import { OptionList, SectionTitle, ToggleRow, ui } from './ui';

/**
 * The website's StaffForm: the details of a card and what its master is paid. Hiding a card is «Уволить» and bringing it back is
 * «Восстановить»: the form sends the state as it is. `money: false`: the finance section is off, the terms are kept as they were saved.
 */
export function StaffProfileForm({ bizId, initial, money, onSaved }: { bizId: string; initial: StaffFormState; money: boolean; onSaved: () => void }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [form, setForm] = useState(initial);
    const [problems, setProblems] = useState<StaffFormProblems>({});
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const nameInput = useRef<TextInput>(null);
    const phoneInput = useRef<TextInput>(null);
    const emailInput = useRef<TextInput>(null);
    useEffect(() => setForm(initial), [initial]);
    const showPlanError = usePlanErrorPrompt({ bizId });
    const share = readShare(form.percent_master);

    const set = (patch: Partial<StaffFormState>, field?: keyof StaffFormProblems) => {
        setForm((current) => ({ ...current, ...patch }));
        if (field) setProblems((current) => ({ ...current, [field]: undefined }));
    };
    const problem = (field: keyof StaffFormProblems) => { const key = problems[field]; return key ? t(key) : undefined; };

    const save = async () => {
        const result = validateStaffForm(form, initial.phone);
        setProblems(result.ok ? {} : result.problems);
        setError(null);
        if (!result.ok) {
            const { name, phone, email } = result.problems;
            (name ? nameInput : phone ? phoneInput : email ? emailInput : null)?.current?.focus();
            return;
        }
        setSaving(true);
        try {
            await updateStaff(bizId, result.body);
            await queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(bizId) });
            showToast(t('manageStaff.saved'), 'success');
            onSaved();
        } catch (cause) {
            // 409 plan_limit: the card counts towards the plan.
            if (showPlanError(cause)) return;
            setError(staffErrorMessage(cause, t('manageStaff.staff.form.saveFailed'), t));
        } finally {
            setSaving(false);
        }
    };

    return (
        <View style={styles.form}>
            <FieldGroup>
                <FormField
                    ref={nameInput}
                    label={t('manageStaff.staff.form.fullName.label')}
                    required
                    value={form.full_name}
                    onChangeText={(full_name) => set({ full_name }, 'name')}
                    error={problem('name')}
                    maxLength={100}
                    testID="staff-form-name"
                />
                <PhoneField
                    ref={phoneInput}
                    label={t('manageStaff.staff.form.phone.label')}
                    value={form.phone}
                    onChangeText={(phone) => set({ phone }, 'phone')}
                    error={problem('phone')}
                    autoComplete="off"
                    testID="staff-form-phone"
                />
                <FormField
                    ref={emailInput}
                    label={t('manageStaff.staff.form.email.label')}
                    value={form.email}
                    onChangeText={(email) => set({ email }, 'email')}
                    error={problem('email')}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    testID="staff-form-email"
                />
            </FieldGroup>

            {form.walk_in_enabled === undefined ? null : (
                <Card variant="plain" padding="md" style={styles.switchCard}>
                    <ToggleRow
                        label={t('manageStaff.staff.form.walkIn.label')}
                        hint={t('manageStaff.staff.form.walkIn.hint')}
                        value={form.walk_in_enabled}
                        onChange={(walk_in_enabled) => set({ walk_in_enabled })}
                        testID="staff-form-walk-in"
                    />
                </Card>
            )}

            {money ? (
                <Fold
                    title={t('manageStaff.staff.form.income.title')}
                    hint={[
                        t('manageStaff.staff.form.income.now', { percent: initial.percent_master }),
                        initial.hourly_rate ? t('manageStaff.staff.form.hourly.now', { rate: initial.hourly_rate }) : null,
                    ].filter(Boolean).join(', ')}
                    keepOpen={Boolean(problems.share || problems.rate)}
                    testID="staff-form-pay"
                >
                    <FieldGroup>
                        <FormField
                            label={t('manageStaff.staff.form.income.master.label')}
                            value={form.percent_master}
                            onChangeText={(percent_master) => set({ percent_master }, 'share')}
                            hint={share === null ? undefined : t('manageStaff.staff.form.income.rest', { percent: restOf(share) })}
                            error={problem('share')}
                            keyboardType="decimal-pad"
                            testID="staff-form-master"
                        />
                        <FormField
                            label={t('manageStaff.staff.form.hourly.rate.label')}
                            value={form.hourly_rate}
                            onChangeText={(hourly_rate) => set({ hourly_rate }, 'rate')}
                            hint={t('manageStaff.staff.form.hourly.desc')}
                            error={problem('rate')}
                            keyboardType="decimal-pad"
                            testID="staff-form-rate"
                        />
                    </FieldGroup>
                </Fold>
            ) : null}

            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <Button title={t('manageStaff.staff.form.save.button')} onPress={() => void save()} loading={saving} fullWidth testID="staff-form-save" />
        </View>
    );
}

const serviceName = (service: StaffService, locale: string) =>
    (locale === 'ky' && service.name_ky) || (locale === 'en' && service.name_en) || service.name_ru;

/** The website's StaffServicesEditor: the services of the staff's branch the person performs; every tick is saved at once by the website's route (audit M19). */
export function StaffServicesEditor({ bizId, staffId, branchId, onAddService }: { bizId: string; staffId: string; branchId: string; onAddService?: () => void }) {
    const { t, locale } = useLanguage();
    const [pendingId, setPendingId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const query = useQuery({
        queryKey: staffQueryKeys.services(bizId, staffId, branchId),
        queryFn: async () => {
            await ensureCurrentBusiness(bizId);
            const [services, links] = await Promise.all([
                supabase.from('services').select('id,name_ru,name_ky,name_en,duration_min,branch_id,active')
                    .eq('branch_id', branchId).eq('active', true).order('name_ru'),
                supabase.from('service_staff').select('service_id').eq('staff_id', staffId),
            ]);
            if (services.error) throw services.error;
            if (links.error) throw links.error;
            return {
                services: (services.data ?? []) as StaffService[],
                allowed: new Set((links.data ?? []).map((row) => String((row as { service_id: string }).service_id))),
            };
        },
    });

    const toggle = async (serviceId: string, on: boolean) => {
        if (pendingId) return;
        setPendingId(serviceId);
        setError(null);
        try {
            await catalogApi.setServiceMaster(bizId, serviceId, staffId, on);
            await query.refetch();
        } catch (cause) {
            setError(staffErrorMessage(cause, t('manageStaff.staff.form.saveFailed'), t));
        } finally {
            setPendingId(null);
        }
    };

    if (query.isLoading) return <SkeletonList rows={3} avatar={false} />;
    if (!query.data) {
        return (
            <ErrorState
                compact
                title={t('manageStaff.loadError')}
                message={staffErrorMessage(query.error, t('staff.checkConnection'), t)}
                onRetry={() => void query.refetch()}
            />
        );
    }
    const { services, allowed } = query.data;
    if (services.length === 0) {
        return (
            <FeedbackBanner
                variant="warning"
                title={t('manageStaff.staff.services.empty.title')}
                message={t('manageStaff.staff.services.empty.desc')}
                action={onAddService ? <Button title={t('manageStaff.staff.services.empty.add')} onPress={onAddService} variant="outline" size="sm" testID="staff-service-add" /> : undefined}
            />
        );
    }
    return (
        <View style={ui.gap}>
            {services.some(({ id }) => allowed.has(id)) ? null : (
                <FeedbackBanner variant="warning" title={t('manageStaff.staff.services.none.title')} message={t('manageStaff.staff.services.none.hint')} compact />
            )}
            <TickList
                items={services.map((service) => ({
                    id: service.id,
                    title: serviceName(service, locale),
                    note: `${service.duration_min} ${t('manageStaff.staff.cabinet.services.duration')}`,
                }))}
                ticked={allowed}
                onChange={([id], on) => void toggle(id, on)}
                all={false}
                disabled={pendingId !== null}
                error={error ?? undefined}
                testID="staff-service"
            />
        </View>
    );
}

/** The website's TransferStaffDialog: a permanent move to another active branch. */
export function StaffTransferPanel({ bizId, staffId, currentBranchId, branches }: {
    bizId: string;
    staffId: string;
    currentBranchId: string;
    branches: { id: string; name: string }[];
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [open, setOpen] = useState(false);
    const [target, setTarget] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    // The transfer went through and left bookings outside the moved week: they are listed, the panel stays open.
    const [left, setLeft] = useState(false);
    const others = branches.filter((branch) => branch.id !== currentBranchId);
    const current = branches.find((branch) => branch.id === currentBranchId);

    const submit = async () => {
        if (!target) { setError(t('manageStaff.staff.transfer.errors.selectBranch')); return; }
        setLoading(true);
        setError(null);
        setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            const leftBehind = await transferStaff(bizId, staffId, target, currentBranchId);
            showToast(t('manageStaff.transferDone'), 'success');
            if (leftBehind.total) { setConflicts(leftBehind); setLeft(true); } else setOpen(false);
            await queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(bizId) });
        } catch (cause) {
            setConflicts(scheduleConflictsOf(cause));
            setError(staffErrorMessage(cause, t('manageStaff.saveFailed'), t));
        } finally {
            setLoading(false);
        }
    };

    if (!open) {
        return (
            <Button
                title={t('manageStaff.staff.transfer.button')}
                onPress={() => { setOpen(true); setTarget(''); setError(null); setConflicts(NO_SCHEDULE_CONFLICTS); setLeft(false); }}
                variant="outline"
                leadingIcon={<Ionicons name="swap-horizontal" size={18} color={colors.text.primary} />}
                fullWidth
            />
        );
    }

    return (
        <Card variant="plain" padding="md" style={ui.gap}>
            <SectionTitle title={t('manageStaff.staff.transfer.title')} description={t('manageStaff.staff.transfer.subtitle')} />
            <KeyValueRow label={t('manageStaff.staff.transfer.current').replace(/:\s*$/, '')} value={current?.name ?? '—'} />
            <Text style={ui.label}>{t('manageStaff.staff.transfer.target.label')}</Text>
            <OptionList options={others.map((branch) => ({ value: branch.id, label: branch.name }))} value={target} onChange={(value) => { setTarget(value); setError(null); setConflicts(NO_SCHEDULE_CONFLICTS); }} disabled={loading} />
            <FeedbackBanner variant="info" message={t('manageStaff.scheduling.transferHint')} compact />
            <FeedbackBanner
                variant="warning"
                title={t('manageStaff.staff.transfer.warning.title')}
                message={[
                    t('manageStaff.staff.transfer.warning.permanent'),
                    t('manageStaff.staff.transfer.warning.bookings'),
                    t('manageStaff.staff.transfer.warning.history'),
                ].join(' ')}
                compact
            />
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {left ? <FeedbackBanner variant="warning" message={t('manageStaff.transferLeftBookings')} compact /> : null}
            <ScheduleConflictList bizId={bizId} conflicts={conflicts} />
            <View style={styles.actions}>
                <Button title={t('manageStaff.staff.transfer.cancel')} onPress={() => setOpen(false)} variant="ghost" disabled={loading} style={styles.secondary} />
                <Button title={t('manageStaff.staff.transfer.submit')} onPress={() => void submit()} loading={loading} disabled={!target || left} style={styles.primary} />
            </View>
        </Card>
    );
}

/** The website's DangerActions: a dismissal, confirmed; the history stays and the card can be brought back. */
export function StaffDismissal({ bizId, staffId, staffName, onDone }: {
    bizId: string;
    staffId: string;
    staffName: string;
    onDone: () => void;
}) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const dismiss = async () => {
        const accepted = await confirm({
            title: t('manageStaff.staff.danger.dismiss.title'),
            message: t('manageStaff.staff.danger.dismiss.confirm', { name: staffName }),
            confirmLabel: t('manageStaff.staff.actions.dismiss'),
            cancelLabel: t('manageStaff.common.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;
        setBusy(true);
        setError(null);
        try {
            await runStaffAction(bizId, staffId, 'dismiss');
            await queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(bizId) });
            onDone();
        } catch (cause) {
            setError(staffErrorMessage(cause, t('manageStaff.actionFailed'), t));
        } finally {
            setBusy(false);
        }
    };

    return (
        <View style={ui.gap}>
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <Button
                title={t('manageStaff.staff.danger.dismiss.button')}
                onPress={() => void dismiss()}
                variant="outline"
                textStyle={styles.dangerText}
                loading={busy}
                fullWidth
                testID="staff-dismiss"
            />
            <Text style={ui.muted}>{t('manageStaff.staff.danger.dismiss.desc')}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    form: { gap: space.lg },
    switchCard: { paddingVertical: space.xs },
    actions: { flexDirection: 'row', gap: space.md },
    secondary: { flex: 1 },
    primary: { flex: 2 },
    dangerText: { color: colors.tone.danger.fg },
});
