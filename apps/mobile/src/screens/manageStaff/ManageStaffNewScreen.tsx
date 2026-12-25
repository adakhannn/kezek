import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import SegmentedTabs from '../../components/SegmentedTabs';
import ActionBar from '../../components/ui/ActionBar';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Input from '../../components/ui/Input';
import PhoneField from '../../components/ui/PhoneField';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useRereadOnReturn } from '../../hooks/useRereadOnReturn';
import { useLanguage } from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { RootStackParamList } from '../../navigation/types';
import { AddBranchFirst } from '../manage/catalog/AddBranchFirst';
import { ensureCurrentBusiness } from '../manage/currentBusiness';
import { announceNextLaunchStep } from '../manage/overview/launchNav';
import { fetchOverview } from '../manage/overview/overviewData';
import { createSelfStaffCard, createStaffByName, createStaffFromUser, inviteToStaffCard, searchUsers } from './api';
import { usePlanErrorPrompt } from '../manage/billing/planErrors';
import { staffErrorMessage } from './errors';
import { staffQueryKeys } from './queryKeys';
import type { FoundUser } from './types';
import { OptionList, ToggleRow, ui } from './ui';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageStaffNew'>;
type Mode = 'byName' | 'byAccount';

/**
 * /dashboard/staff/new: «Я сам работаю мастером», a master by name (no Kezek account) or an
 * invitation of an existing account (API-06). With `staffId` the invitation is for that card
 * without an account («Связать с аккаунтом»); accepting it links the card.
 */
export default function ManageStaffNewScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageStaffNew'>>();
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const linkStaffId = params.staffId ?? null;
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };
    // A master over the plan's limit (409 plan_limit): the dialog leads to «Тариф».
    const showPlanError = usePlanErrorPrompt(routeParams);

    const [mode, setMode] = useState<Mode>('byName');
    const [q, setQ] = useState('');
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<FoundUser[]>([]);
    const [selectedUserId, setSelectedUserId] = useState('');
    const [branchId, setBranchId] = useState('');
    const [isActive, setIsActive] = useState(true);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [hasSearched, setHasSearched] = useState(false);
    const [creating, setCreating] = useState(false);
    const [invitation, setInvitation] = useState<'pending' | 'already_staff' | null>(null);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [nameError, setNameError] = useState<string | null>(null);
    const [created, setCreated] = useState<string | null>(null);
    const [selfBusy, setSelfBusy] = useState(false);
    const [selfDone, setSelfDone] = useState(false);

    const branches = useQuery({
        queryKey: [...staffQueryKeys.business(params.bizId), 'branches'],
        queryFn: async () => {
            await ensureCurrentBusiness(params.bizId);
            const { data, error } = await supabase.from('branches').select('id,name').eq('biz_id', params.bizId).eq('is_active', true).order('name');
            // FE-08: a failed read is an error, not "no branches".
            if (error) throw error;
            return (data ?? []) as { id: string; name: string }[];
        },
        // A card that is linked to an account has its branch already.
        enabled: !linkStaffId,
        // A branch added a minute ago is offered at once.
        staleTime: 0,
    });
    // The branch is added on another screen: coming back reads the list again.
    useRereadOnReturn(branches.data?.length === 0, branches.refetch);
    // Whether «Я сам работаю мастером» is offered: the same answer as the owner home.
    const overview = useQuery({
        queryKey: ['manage-overview', params.bizId],
        queryFn: async () => {
            await ensureCurrentBusiness(params.bizId);
            return fetchOverview(params.bizId);
        },
        enabled: !linkStaffId,
    });
    const canAddSelf = !linkStaffId && !selfDone && Boolean(overview.data?.canAddSelfAsStaff);

    useEffect(() => {
        if (!branchId && branches.data?.[0]) setBranchId(branches.data[0].id);
    }, [branches.data, branchId]);

    const refreshLists = async () => {
        await queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(params.bizId) });
        await queryClient.invalidateQueries({ queryKey: ['manage-overview', params.bizId] });
    };

    const doSearch = async () => {
        const normalized = q.trim();
        // The person chosen in the former search is not in the new one.
        setResults([]);
        setSelectedUserId('');
        setHasSearched(false);
        setInvitation(null);
        if (!normalized) {
            setSearchError(t('manageStaff.staff.new.table.empty.enterQuery'));
            return;
        }
        setLoading(true);
        setSearchError(null);
        try {
            const found = await searchUsers(params.bizId, normalized);
            setResults(found);
            // An exact phone or e-mail finds one person: there is nobody to choose between.
            if (found.length === 1) setSelectedUserId(found[0].id);
            setHasSearched(true);
        } catch (error) {
            setSearchError(staffErrorMessage(error, t('manageStaff.searchFailed'), t));
        } finally {
            setLoading(false);
        }
    };

    const invite = async () => {
        if (!selectedUserId) { showToast(t('manageStaff.staff.new.errors.selectUser'), 'error'); return; }
        if (!linkStaffId && !branchId) { showToast(t('manageStaff.staff.new.errors.selectBranch'), 'error'); return; }
        setCreating(true);
        try {
            const result = linkStaffId
                ? await inviteToStaffCard(params.bizId, { userId: selectedUserId, staffId: linkStaffId })
                : await createStaffFromUser(params.bizId, { userId: selectedUserId, branchId, isActive });
            setInvitation(result.status === 'already_staff' ? 'already_staff' : 'pending');
            // Sent: the form is ready for the next person.
            setQ('');
            setResults([]);
            setSelectedUserId('');
            setHasSearched(false);
            await refreshLists();
        } catch (error) {
            if (showPlanError(error)) return;
            showToast(staffErrorMessage(error, t('manageStaff.staff.new.errors.createFailed'), t), 'error');
        } finally {
            setCreating(false);
        }
    };

    const addByName = async () => {
        const fullName = name.trim();
        if (!fullName) { setNameError(t('manageStaff.staff.new.byName.nameRequired')); return; }
        if (isPhoneIncomplete(phone)) { setNameError(t('ui.phone.invalid')); return; }
        if (!branchId) { setNameError(t('manageStaff.staff.new.byName.noBranch')); return; }
        setNameError(null);
        setCreating(true);
        try {
            await createStaffByName(params.bizId, { fullName, phone: phone.trim() || null, branchId });
            setCreated(fullName);
            setName('');
            setPhone('');
            await refreshLists();
            await announceNextLaunchStep(navigation, routeParams, t);
        } catch (error) {
            if (showPlanError(error)) return;
            setNameError(staffErrorMessage(error, t('manageStaff.staff.new.errors.createFailed'), t));
        } finally {
            setCreating(false);
        }
    };

    const addSelf = async () => {
        setSelfBusy(true);
        try {
            await createSelfStaffCard(params.bizId);
            setSelfDone(true);
            showToast(t('ops.home.launch.selfStaff.created'), 'success');
            await refreshLists();
            await announceNextLaunchStep(navigation, routeParams, t);
        } catch (error) {
            if (showPlanError(error)) return;
            showToast(staffErrorMessage(error, t('ops.home.launch.selfStaff.failed'), t), 'error');
        } finally {
            setSelfBusy(false);
        }
    };

    const branchList = branches.data ?? [];
    if (!linkStaffId && branchList.length === 0) {
        if (branches.isFetching) {
            return (
                <Screen>
                    <SkeletonCard lines={2} />
                    <SkeletonCard lines={3} />
                </Screen>
            );
        }
        // Without a connection the read waits: nothing loads, there is no error and no list. That is not «no branch».
        if (branches.error || !branches.data) {
            return (
                <Screen>
                    <ErrorState
                        title={t('manageStaff.loadError')}
                        message={staffErrorMessage(branches.error, t('staff.checkConnection'), t)}
                        onRetry={() => void branches.refetch()}
                    />
                </Screen>
            );
        }
        return (
            <Screen testID="manage-staff-new-no-branch">
                <AddBranchFirst onAdd={() => navigation.navigate('ManageBranchEdit', routeParams)} />
            </Screen>
        );
    }
    const showByName = !linkStaffId && mode === 'byName';
    const footer = showByName
        ? { title: t('manageStaff.staff.new.byName.submit'), onPress: () => void addByName(), testID: 'manage-staff-new-by-name-submit' }
        : {
            title: t('manageStaff.staff.new.link.submit'),
            onPress: () => void invite(),
            testID: 'manage-staff-new-create',
        };

    const branchSection = linkStaffId ? null : (
        <Section title={t('manageStaff.staff.new.branch.label')}>
            <OptionList
                card
                options={branchList.map((branch) => ({ value: branch.id, label: branch.name }))}
                value={branchId}
                onChange={setBranchId}
                testID="manage-staff-new-branch"
            />
        </Section>
    );

    return (
        <Screen
            keyboard
            testID="manage-staff-new"
            footer={<ActionBar primary={{ ...footer, loading: creating }} />}
        >
            {/* The header says "Добавить сотрудника": one muted line names the business. */}
            {params.bizName ? <ScreenIntro>{params.bizName}</ScreenIntro> : null}

            {linkStaffId ? (
                <FeedbackBanner
                    variant="info"
                    title={t('manageStaff.staff.new.link.title', { name: params.staffName ?? '' })}
                    message={t('manageStaff.staff.new.link.hint')}
                    compact
                />
            ) : null}

            {canAddSelf ? (
                <Card variant="plain" padding="md" style={styles.selfCard} testID="manage-staff-new-self">
                    <Button
                        title={t('ops.home.launch.selfStaff.button')}
                        onPress={() => void addSelf()}
                        loading={selfBusy}
                        variant="secondary"
                        fullWidth
                        accessibilityLabel={t('ops.home.launch.selfStaff.a11y')}
                        testID="manage-staff-new-self-button"
                    />
                    <Text style={ui.muted}>{t('ops.home.launch.selfStaff.hint')}</Text>
                </Card>
            ) : null}

            {!linkStaffId ? (
                <SegmentedTabs
                    tabs={[
                        { key: 'byName', label: t('manageStaff.staff.new.tab.byName') },
                        { key: 'byAccount', label: t('manageStaff.staff.new.tab.byAccount') },
                    ] as const}
                    value={mode}
                    onChange={setMode}
                    testID="manage-staff-new-mode"
                />
            ) : null}

            {showByName ? (
                <>
                    <Section title={t('manageStaff.staff.new.byName.title')} caption={t('manageStaff.staff.new.byName.hint')}>
                        {created ? (
                            <FeedbackBanner variant="success" message={t('manageStaff.staff.new.byName.created', { name: created })} compact />
                        ) : null}
                        {nameError ? <FeedbackBanner variant="danger" message={nameError} compact /> : null}
                        <Input
                            label={t('manageStaff.staff.new.byName.name')}
                            value={name}
                            onChangeText={setName}
                            placeholder={t('manageStaff.staff.new.byName.namePlaceholder')}
                            maxLength={100}
                            required
                            testID="manage-staff-new-name"
                        />
                        <PhoneField
                            label={t('manageStaff.staff.new.byName.phone')}
                            value={phone}
                            onChangeText={setPhone}
                            autoComplete="off"
                            testID="manage-staff-new-phone"
                        />
                    </Section>
                    {branchSection}
                </>
            ) : (
                <>
                    {!linkStaffId ? <Text style={ui.muted}>{t('manageStaff.staff.new.byAccount.hint')}</Text> : null}
                    {invitation ? (
                        <FeedbackBanner
                            variant="success"
                            message={t(invitation === 'pending' ? 'manageStaff.staff.new.invitation.sent' : 'manageStaff.staff.new.invitation.alreadyInTeam')}
                            action={<Button title={t('manageStaff.staff.new.invitation.toList')} onPress={() => navigation.goBack()} size="sm" variant="outline" />}
                        />
                    ) : null}

                    <Section title={t('manageStaff.staff.new.search.label')} caption={t('manageStaff.staff.new.search.hint')}>
                        <View style={styles.searchRow}>
                            <Input
                                value={q}
                                onChangeText={setQ}
                                placeholder={t('manageStaff.staff.new.search.placeholder')}
                                accessibilityLabel={t('manageStaff.staff.new.search.label')}
                                leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />}
                                autoCapitalize="none"
                                autoCorrect={false}
                                returnKeyType="search"
                                onSubmitEditing={() => void doSearch()}
                                containerStyle={styles.searchInput}
                                testID="manage-staff-new-query"
                            />
                            <Button
                                title={t(loading ? 'manageStaff.staff.new.search.searching' : 'manageStaff.staff.new.search.button')}
                                onPress={() => void doSearch()}
                                loading={loading}
                                variant="secondary"
                                style={styles.searchButton}
                            />
                        </View>
                        {searchError ? <FeedbackBanner variant="danger" message={searchError} compact /> : null}
                        {results.length === 0 ? (
                            hasSearched ? <Text style={ui.muted} accessibilityLiveRegion="polite">{t('manageStaff.staff.new.table.empty.noResults')}</Text> : null
                        ) : (
                            <OptionList
                                card
                                options={results.map((user) => ({
                                    value: user.id,
                                    label: user.full_name,
                                    hint: [user.phone, user.email].filter(Boolean).join(' · ') || '—',
                                }))}
                                value={selectedUserId}
                                onChange={setSelectedUserId}
                                testID="manage-staff-new-results"
                            />
                        )}
                    </Section>

                    {/* The rest of the form is for the person found. */}
                    {results.length > 0 ? branchSection : null}

                    {!linkStaffId && results.length > 0 ? (
                        <Card variant="plain" padding="md" style={styles.switchCard}>
                            <ToggleRow label={t('manageStaff.staff.new.active.label')} value={isActive} onChange={setIsActive} />
                        </Card>
                    ) : null}
                </>
            )}
        </Screen>
    );
}

const styles = StyleSheet.create({
    searchRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
    searchInput: { flex: 1, width: undefined, marginBottom: 0 },
    searchButton: { minWidth: 88 },
    switchCard: { paddingVertical: space.xs },
    selfCard: { gap: space.sm },
});
