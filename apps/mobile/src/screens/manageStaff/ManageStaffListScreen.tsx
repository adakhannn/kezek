import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';

import Avatar from '../../components/ui/Avatar';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import Fold from '../../components/ui/Fold';
import Input from '../../components/ui/Input';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import { SkeletonList } from '../../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space, type Tone } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { getErrorMessage } from '../../lib/errors';
import type { RootStackParamList } from '../../navigation/types';
import { staffLimitLine } from '../manage/billing/billingData';
import { fetchStaffList } from './api';
import { staffQueryKeys } from './queryKeys';
import { RestoreStaffButton } from './RestoreStaffButton';
import type { StaffRow } from './types';
import { ui } from './ui';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageStaff'>;
type Mark = { key: MobileI18nKey; tone: Tone };

/** With more people than this a name is typed sooner than found. */
const SEARCH_AFTER = 10;

/**
 * /dashboard/staff: everybody in one list, a line each; the card behind it holds the rest. What keeps clients from booking a master is said
 * here already.
 */
export default function ManageStaffListScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageStaff'>>();
    const { t } = useLanguage();
    const [query, setQuery] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const route = { bizId: params.bizId, bizName: params.bizName, tz: params.tz };

    const list = useQuery({
        queryKey: staffQueryKeys.list(params.bizId),
        queryFn: () => fetchStaffList(params.bizId),
    });

    const refresh = async () => {
        setRefreshing(true);
        try { await list.refetch(); } finally { setRefreshing(false); }
    };

    if (list.isLoading) {
        return (
            <Screen>
                <SkeletonList rows={5} testID="manage-staff-loading" />
            </Screen>
        );
    }
    if (!list.data) {
        return (
            <Screen>
                <ErrorState
                    title={t('manageStaff.staff.listLoadError')}
                    // A failed read gets the app's message: the server's text names one employee.
                    message={getErrorMessage(list.error, t('staff.checkConnection'), t)}
                    onRetry={() => void list.refetch()}
                />
            </Screen>
        );
    }

    const people = list.data.rows;
    const invited = list.data.pendingInvitationStaffIds ?? [];
    const wanted = query.trim().toLowerCase();
    const found = people.filter((row) => row.full_name.toLowerCase().includes(wanted));
    const working = found.filter((row) => row.is_active);
    const hidden = found.filter((row) => !row.is_active);
    const severalBranches = new Set(people.map((row) => row.branch_id)).size > 1;
    const nameOf = (row: StaffRow) => row.full_name.trim().toLowerCase();
    const applications = list.data.staffApplications ?? null;
    const waiting = applications?.pending ?? 0;
    // «Активных мастеров: N из M» after the tariffs launch; the row opens «Тариф».
    const staffLimit = staffLimitLine(list.data.planLimits, people.filter((row) => row.is_active).length, t);
    const add = () => navigation.navigate('ManageStaffNew', route);

    const marksOf = (row: StaffRow): Mark[] => {
        const isInvited = invited.includes(row.id);
        return [
            ...(row.has_services === false ? [{ key: 'manageStaff.staff.list.noServices', tone: 'warning' } as const] : []),
            ...(row.has_schedule === false ? [{ key: 'manageStaff.staff.list.noSchedule', tone: 'warning' } as const] : []),
            ...(isInvited ? [{ key: 'manageStaff.staff.card.invitationPending', tone: 'neutral' } as const] : []),
            ...(row.has_account === false && !isInvited ? [{ key: 'manageStaff.staff.list.noAccess', tone: 'neutral' } as const] : []),
        ];
    };
    const person = (row: StaffRow, marks: Mark[], action?: ReactNode) => (
        <PersonRow
            key={row.id}
            row={row}
            note={[
                severalBranches ? row.branches?.name ?? t('manageStaff.staff.card.branchNotSet') : null,
                // Two cards with one name: the contact tells which person each is.
                people.some((other) => other.id !== row.id && nameOf(other) === nameOf(row)) ? row.email || row.phone : null,
            ].filter(Boolean).join(' · ')}
            marks={marks.map(({ key, tone }) => ({ label: t(key), tone }))}
            action={action}
            onPress={() => navigation.navigate('ManageStaffDetail', { ...route, staffId: row.id, staffName: row.full_name })}
        />
    );

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="manage-staff-list">
            <Button
                title={t('manageStaff.staff.addStaff')}
                onPress={add}
                leadingIcon={<Ionicons name="add" size={18} color={colors.accent.onFill} />}
                fullWidth
                testID="manage-staff-add"
            />

            <ListGroup>
                {staffLimit ? (
                    <ListRow
                        icon={staffLimit.over ? 'warning-outline' : 'people-outline'}
                        iconTone={staffLimit.over ? 'warning' : 'accent'}
                        title={staffLimit.text}
                        value={t('billing.menu')}
                        onPress={() => navigation.navigate('ManageBilling', { ...route, tz: params.tz ?? null })}
                        chevron
                        numberOfLines={2}
                        testID="manage-staff-plan-limit"
                    />
                ) : null}
                {applications ? (
                    <ListRow
                        icon="person-add-outline"
                        title={t('manageStaff.dashboard.applications.title')}
                        subtitle={applications.pending === null
                            ? t('manageStaff.dashboard.applications.unavailable')
                            : waiting > 0 ? t('manageStaff.dashboard.applications.pending') : undefined}
                        subtitleNumberOfLines={4}
                        trailing={waiting > 0 ? <Badge label={String(waiting)} tone="accent" size="md" /> : undefined}
                        // The app has its own «Заявки в команду» screen (audit U9): no detour to the website.
                        onPress={() => navigation.navigate('ManageRoleApplications', { ...route, tz: params.tz ?? null })}
                    />
                ) : null}
                {/* «График» of the team (schedule step 5): the week, the day card, day-off settings, closed branch dates. */}
                <ListRow
                    icon="time-outline"
                    title={t('teamSchedule.title')}
                    subtitle={t('teamSchedule.entryHint')}
                    subtitleNumberOfLines={4}
                    onPress={() => navigation.navigate('ManageSchedule', { ...route, tz: params.tz ?? null })}
                    testID="manage-staff-schedule"
                />
            </ListGroup>

            {people.length > SEARCH_AFTER ? (
                <Input
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t('manageStaff.staff.search.placeholder')}
                    accessibilityLabel={t('manageStaff.staff.search.placeholder')}
                    leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />}
                    autoCorrect={false}
                    containerStyle={styles.search}
                    testID="manage-staff-search"
                />
            ) : null}

            {people.length === 0 ? (
                <EmptyState icon="people-outline" compact title={t('manageStaff.staff.empty.noStaff')} message={t('manageStaff.staff.empty.noStaffDesc')} />
            ) : found.length === 0 ? <Text style={ui.muted} accessibilityLiveRegion="polite">{t('manageStaff.staff.empty.notFound')}</Text> : null}

            {working.length > 0 ? (
                <ListGroup testID="manage-staff-working">{working.map((row) => person(row, marksOf(row)))}</ListGroup>
            ) : null}

            {hidden.length > 0 ? (
                // Open while somebody is looked for by name: the person may be here.
                <Fold title={t('manageStaff.staff.list.hidden', { count: hidden.length })} keepOpen={wanted !== ''} testID="manage-staff-hidden">
                    <ListGroup>
                        {hidden.map((row) => person(row, [], <RestoreStaffButton {...route} staffId={row.id} name={row.full_name} />))}
                    </ListGroup>
                </Fold>
            ) : null}
        </Screen>
    );
}

/** One line of the list: the name, the branch when there are several, what is missing. */
function PersonRow({ row, note, marks, action, onPress }: {
    row: StaffRow;
    note: string;
    marks: { label: string; tone: Tone }[];
    action?: ReactNode;
    onPress: () => void;
}) {
    return (
        <View style={styles.line} testID={`manage-staff-${row.id}`}>
            <Pressable
                onPress={onPress}
                accessibilityRole="button"
                accessibilityLabel={[row.full_name, note, ...marks.map(({ label }) => label)].filter(Boolean).join(', ')}
                style={({ pressed }) => [styles.person, pressed ? ui.pressed : null]}
            >
                <Avatar name={row.full_name} uri={row.avatar_url} size={40} />
                <View style={styles.words}>
                    <Text style={ui.strong} numberOfLines={2}>{row.full_name}</Text>
                    {note ? <Text style={ui.muted} numberOfLines={2}>{note}</Text> : null}
                    {marks.length > 0 ? (
                        <View style={styles.marks}>{marks.map(({ label, tone }) => <Badge key={label} label={label} tone={tone} />)}</View>
                    ) : null}
                </View>
                {action ? null : <Ionicons name="chevron-forward" size={18} color={colors.text.tertiary} />}
            </Pressable>
            {action}
        </View>
    );
}

const styles = StyleSheet.create({
    search: { marginBottom: 0 },
    line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    person: { flex: 1, minHeight: MIN_TOUCH_TARGET + space.lg, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
    words: { flex: 1, minWidth: 0, gap: space.xxs },
    marks: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs },
});
