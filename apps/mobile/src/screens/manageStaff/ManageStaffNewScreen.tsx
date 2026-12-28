import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';
import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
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
import FormField, { FieldGroup } from '../../components/ui/FormField';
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
import type { RootStackParamList } from '../../navigation/types';
import { usePlanErrorPrompt } from '../manage/billing/planErrors';
import { AddBranchFirst } from '../manage/catalog/AddBranchFirst';
import { ensureCurrentBusiness } from '../manage/currentBusiness';
import { useLaunchGuide } from '../manage/overview/launchNav';
import { fetchOverview } from '../manage/overview/overviewData';
import { createSelfStaffCard, createStaffByName, createStaffFromUser, inviteToStaffCard, searchUsers } from './api';
import { readCardBranches, type CardBranch } from './cardBranches';
import { staffErrorMessage } from './errors';
import { NewCardResult, NewCardSetupFields, useNewCardSetup, type NewCard } from './NewCardSetup';
import { staffQueryKeys } from './queryKeys';
import type { FoundUser } from './types';
import { OptionList, ui } from './ui';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageStaffNew'>;
type Params = RouteProp<RootStackParamList, 'ManageStaffNew'>;

/**
 * /dashboard/staff/new: «Я тоже работаю мастером», a master by name (no Kelchi account) or an invitation of an existing account (API-06),
 * each with the services and the hours clients can book at once. With `staffId` the invitation is for that card without an account
 * («Связать с аккаунтом»); accepting it links the card. A card that was added takes the place of the form.
 */
export default function ManageStaffNewScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<Params>();
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const link = params.staffId ? { id: params.staffId, name: params.staffName ?? '' } : null;
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };
    const guide = useLaunchGuide(navigation, routeParams);
    const [card, setCard] = useState<NewCard | null>(null);

    const branches = useQuery({
        queryKey: [...staffQueryKeys.business(params.bizId), 'card-branches'],
        queryFn: () => readCardBranches(params.bizId),
        // A card that is linked to an account has its branch already.
        enabled: !link,
        // A branch, a service or the hours added a minute ago are offered at once.
        staleTime: 0,
    });
    // The branch is added on another screen: coming back reads the list again.
    useRereadOnReturn(branches.data?.length === 0, branches.refetch);

    const refreshLists = async () => {
        await queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(params.bizId) });
        await queryClient.invalidateQueries({ queryKey: ['manage-overview', params.bizId] });
    };
    const added = async (next: NewCard) => {
        setCard(next);
        await refreshLists();
        await guide();
    };

    if (card) {
        const person = { staffId: card.id, staffName: card.master };
        return (
            <Screen testID="manage-staff-new-result">
                <NewCardResult
                    card={card}
                    bizId={params.bizId}
                    bizName={params.bizName ?? null}
                    tz={resolveBusinessTimeZone(params.tz)}
                    onMore={link ? null : () => setCard(null)}
                    // The card takes this screen's place: «Назад» from it leads to the list, not to a form that was sent.
                    onOpen={() => navigation.replace('ManageStaffDetail', { ...routeParams, ...person })}
                    onFind={() => navigation.push('ManageStaffNew', { ...routeParams, ...person })}
                    onChanged={() => void refreshLists()}
                />
            </Screen>
        );
    }
    if (!link && !branches.data?.length) {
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
    return <NewStaffForm branches={branches.data ?? []} link={link} onAdded={added} />;
}

function NewStaffForm({ branches, link, onAdded }: { branches: CardBranch[]; link: { id: string; name: string } | null; onAdded: (card: NewCard) => Promise<void> }) {
    const { params } = useRoute<Params>();
    const { bizId } = params;
    const { t } = useLanguage();
    const { showToast } = useToast();
    // A master over the plan's limit (409 plan_limit): the dialog leads to «Тариф».
    const showPlanError = usePlanErrorPrompt({ bizId, bizName: params.bizName, tz: params.tz ?? null });
    const setup = useNewCardSetup(branches);

    const [mode, setMode] = useState<'byName' | 'byAccount'>('byName');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const nameInput = useRef<TextInput>(null);
    const phoneInput = useRef<TextInput>(null);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [problems, setProblems] = useState<{ name?: boolean; phone?: boolean }>({});

    const [q, setQ] = useState('');
    const [searching, setSearching] = useState(false);
    const [results, setResults] = useState<FoundUser[]>([]);
    const [selectedUserId, setSelectedUserId] = useState('');
    const [searchError, setSearchError] = useState<string | null>(null);
    const [hasSearched, setHasSearched] = useState(false);
    const [inTeam, setInTeam] = useState(false);

    // Whether «Я тоже работаю мастером» is offered: the same answer as the owner home.
    const [selfBusy, setSelfBusy] = useState(false);
    const overview = useQuery({
        queryKey: ['manage-overview', bizId],
        queryFn: async () => {
            await ensureCurrentBusiness(bizId);
            return fetchOverview(bizId);
        },
        enabled: !link,
    });

    const byName = !link && mode === 'byName';
    const choose = (next: typeof mode) => {
        setMode(next);
        setError(null);
    };

    const doSearch = async () => {
        const normalized = q.trim();
        // The person chosen in the former search is not in the new one.
        setResults([]);
        setSelectedUserId('');
        setHasSearched(false);
        setInTeam(false);
        setError(null);
        if (!normalized) {
            setSearchError(t('manageStaff.staff.new.table.empty.enterQuery'));
            return;
        }
        setSearching(true);
        setSearchError(null);
        try {
            const found = await searchUsers(bizId, normalized);
            setResults(found);
            // An exact phone or e-mail finds one person: there is nobody to choose between.
            if (found.length === 1) setSelectedUserId(found[0].id);
            setHasSearched(true);
        } catch (cause) {
            setSearchError(staffErrorMessage(cause, t('manageStaff.searchFailed'), t));
        } finally {
            setSearching(false);
        }
    };

    /** Runs the command that makes the card; null: refused, and the reason is shown. */
    const create = async <T,>(command: () => Promise<T>): Promise<T | null> => {
        setError(null);
        setSaving(true);
        try {
            return await command();
        } catch (cause) {
            if (!showPlanError(cause)) setError(staffErrorMessage(cause, t('manageStaff.staff.new.errors.createFailed'), t));
            return null;
        } finally {
            setSaving(false);
        }
    };

    const addByName = async () => {
        const fullName = name.trim();
        const found = { name: !fullName, phone: isPhoneIncomplete(phone) };
        setProblems(found);
        if (found.name || found.phone) {
            (found.name ? nameInput : phoneInput).current?.focus();
            return;
        }
        const made = await create(() => createStaffByName(bizId, { fullName, phone: phone.trim() || null, ...setup.request }));
        if (made) await onAdded({ id: made.id, title: t('manageStaff.staff.new.byName.created', { name: fullName }), setup: made, master: fullName });
    };

    const invite = async () => {
        setInTeam(false);
        const person = results.find(({ id }) => id === selectedUserId);
        if (!person) {
            setError(t('manageStaff.staff.new.errors.selectUser'));
            return;
        }
        const made = await create(() => (link
            ? inviteToStaffCard(bizId, { userId: person.id, staffId: link.id })
            : createStaffFromUser(bizId, { userId: person.id, ...setup.request })));
        if (!made) return;
        if (made.status === 'already_staff') {
            setInTeam(true);
            return;
        }
        await onAdded({
            id: link?.id ?? made.id,
            title: t('manageStaff.staff.new.invitation.sent', { name: person.full_name }),
            text: t('manageStaff.staff.new.invitation.sentText'),
            setup: link ? null : made,
        });
    };

    const addSelf = async () => {
        setSelfBusy(true);
        try {
            const made = await createSelfStaffCard(bizId);
            await onAdded({ id: made.staff_id, title: t('ops.home.launch.selfStaff.created'), setup: made.status === 'created' ? made : null });
        } catch (cause) {
            if (showPlanError(cause)) return;
            showToast(staffErrorMessage(cause, t('ops.home.launch.selfStaff.failed'), t), 'error');
        } finally {
            setSelfBusy(false);
        }
    };

    const submit = byName
        ? { title: t('manageStaff.staff.new.byName.submit'), onPress: () => void addByName(), testID: 'manage-staff-new-by-name-submit' }
        : results.length > 0
            ? { title: t('manageStaff.staff.new.link.submit'), onPress: () => void invite(), testID: 'manage-staff-new-create' }
            : null;

    return (
        <Screen
            keyboard
            testID="manage-staff-new"
            footer={submit ? (
                <ActionBar primary={{ ...submit, loading: saving }}>
                    {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                    {inTeam ? <FeedbackBanner variant="info" message={t('manageStaff.staff.new.invitation.alreadyInTeam')} compact /> : null}
                </ActionBar>
            ) : undefined}
        >
            {/* The header says «Добавить мастера»: one muted line names the business. */}
            {params.bizName ? <ScreenIntro>{params.bizName}</ScreenIntro> : null}

            {link ? (
                <FeedbackBanner
                    variant="info"
                    title={t('manageStaff.staff.new.link.title', { name: link.name })}
                    message={t('manageStaff.staff.new.link.hint')}
                    compact
                />
            ) : null}

            {!link && overview.data?.canAddSelfAsStaff ? (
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

            {!link ? (
                <SegmentedTabs
                    tabs={[
                        { key: 'byName', label: t('manageStaff.staff.new.tab.byName') },
                        { key: 'byAccount', label: t('manageStaff.staff.new.tab.byAccount') },
                    ] as const}
                    value={mode}
                    onChange={choose}
                    testID="manage-staff-new-mode"
                />
            ) : null}

            {byName ? (
                <FieldGroup>
                    <FormField
                        ref={nameInput}
                        label={t('manageStaff.staff.new.byName.name')}
                        value={name}
                        onChangeText={(value) => { setName(value); setProblems((current) => ({ ...current, name: false })); }}
                        placeholder={t('manageStaff.staff.new.byName.namePlaceholder')}
                        maxLength={100}
                        required
                        error={problems.name ? t('manageStaff.staff.new.byName.nameRequired') : undefined}
                        testID="manage-staff-new-name"
                    />
                    <PhoneField
                        ref={phoneInput}
                        label={t('manageStaff.staff.new.byName.phone')}
                        value={phone}
                        onChangeText={(value) => { setPhone(value); setProblems((current) => ({ ...current, phone: false })); }}
                        autoComplete="off"
                        error={problems.phone ? t('ui.phone.invalid') : undefined}
                        testID="manage-staff-new-phone"
                    />
                </FieldGroup>
            ) : (
                <>
                    {!link ? <Text style={ui.muted}>{t('manageStaff.staff.new.byAccount.hint')}</Text> : null}
                    <Section title={t('manageStaff.staff.new.search.label')} caption={t('manageStaff.staff.new.search.hint')}>
                        <View style={styles.searchRow}>
                            <Input
                                value={q}
                                onChangeText={(value) => { setQ(value); setSearchError(null); }}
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
                                title={t(searching ? 'manageStaff.staff.new.search.searching' : 'manageStaff.staff.new.search.button')}
                                onPress={() => void doSearch()}
                                loading={searching}
                                variant="secondary"
                                style={styles.searchButton}
                            />
                        </View>
                        {searchError ? <FeedbackBanner variant="danger" message={searchError} compact /> : null}
                        {results.length > 0 ? (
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
                        ) : hasSearched ? <Text style={ui.muted} accessibilityLiveRegion="polite">{t('manageStaff.staff.new.table.empty.noResults')}</Text> : null}
                    </Section>
                </>
            )}

            {/* By account the rest of the form is for the person found. */}
            {!link && (byName || results.length > 0) ? <NewCardSetupFields branches={branches} setup={setup} disabled={saving} /> : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    searchRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
    searchInput: { flex: 1, width: undefined, marginBottom: 0 },
    searchButton: { minWidth: 88 },
    selfCard: { gap: space.sm },
});
