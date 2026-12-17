import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CLOSURE_NOTE_MAX, closureSentences, formatClosureDates, groupClosures, type ClosureGroup } from '@shared-client/branchClosures';
import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';

import { refreshBookingsToDecide } from '../../../components/bookingsToDecide';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import { DateRangeField } from '../../../components/ui/DateTimeFields';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Input from '../../../components/ui/Input';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLanguage } from '../../../i18n';
import ScheduleConflictList, { scheduleConflictsOf } from '../../manageStaff/ScheduleConflictList';
import { catalogApi, catalogKeys, type CatalogBranch } from './catalogApi';
import { catalogErrorText } from './catalogErrors';
import { ItemCard, ui } from './catalogUi';

const ALL = 'all';

/**
 * «Закрыть филиал на даты», the website's BranchClosuresPanel: one branch or all of them, the words clients will read, the bookings of these days
 * with the same two ways as for a master, and the closed dates with «Открыть». Absent on a server that cannot close branches.
 */
export default function BranchClosuresSection({ bizId, branches, timezone }: { bizId: string; branches: CatalogBranch[]; timezone?: string | null }) {
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const query = useQuery({ queryKey: catalogKeys.closures(bizId), queryFn: () => catalogApi.closures(bizId), retry: 1 });
    const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : ALL);
    const [range, setRange] = useState({ from: '', to: '' });
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);

    const closures = query.data;
    if (!closures && query.isError) {
        return <FeedbackBanner variant="warning" message={t('branchClosures.loadError')} compact />;
    }
    if (!closures || branches.length === 0) return null;

    const { today } = closures;
    const to = range.to || range.from;
    const dates = (value: { from: string; to: string }) => formatClosureDates(value.from, value.to, locale);
    const clear = () => { setError(''); setNotice(''); setConflicts(NO_SCHEDULE_CONFLICTS); };
    const chosenName = branchId === ALL ? t('branchClosures.all') : branches.find((branch) => branch.id === branchId)?.name ?? '';

    const run = async (action: () => Promise<void>) => {
        if (busy) return;
        clear();
        setBusy(true);
        try {
            await action();
            refreshBookingsToDecide(queryClient);
            await queryClient.invalidateQueries({ queryKey: catalogKeys.closures(bizId) });
        } catch (cause) {
            setConflicts(scheduleConflictsOf(cause));
            setError(catalogErrorText(cause, t('branchClosures.saveError'), t));
        } finally {
            setBusy(false);
        }
    };

    /** `closeWithBookings`: «Закрыть и решить позже», after the refusal has shown the bookings. */
    const close = (closeWithBookings: boolean) => run(async () => {
        const left = await catalogApi.closeBranches(bizId, {
            branchIds: branchId === ALL ? ALL : [branchId], from: range.from, to, note: note.trim() || null, ...(closeWithBookings ? { closeWithBookings: true } : {}),
        });
        setNotice(closureSentences(t('branchClosures.closed', { dates: dates({ from: range.from, to }) }), left ? t('manageStaff.scheduleForm.closedLater', { count: left }) : null));
        setRange({ from: '', to: '' });
        setNote('');
    });

    const submit = async () => {
        if (!range.from || range.from < today || to < range.from) {
            clear();
            setError(t('branchClosures.invalid'));
            return;
        }
        const action = t(branchId === ALL ? 'branchClosures.confirmAll' : 'branchClosures.confirm');
        const accepted = await confirm({
            title: action,
            message: closureSentences(t('branchClosures.review', { branch: chosenName, dates: dates({ from: range.from, to }) }), t('branchClosures.reviewHint')),
            confirmLabel: action,
            cancelLabel: t('branchClosures.back'),
        });
        if (accepted) await close(false);
    };

    const open = async (group: ClosureGroup) => {
        const accepted = await confirm({
            title: t('branchClosures.open'),
            message: t(group.from < today ? 'branchClosures.openReviewStarted' : 'branchClosures.openReview'),
            confirmLabel: t('branchClosures.openConfirm'),
            cancelLabel: t('branchClosures.openBack'),
        });
        if (!accepted) return;
        await run(async () => {
            await catalogApi.openBranches(bizId, group.ids);
            setNotice(closureSentences(t('branchClosures.opened', { dates: dates({ from: group.from < today ? today : group.from, to: group.to }) })));
        });
    };

    const groupName = (group: ClosureGroup) => (branches.length > 1 && branches.every((branch) => group.branches.some((item) => item.id === branch.id))
        ? t('branchClosures.all')
        : group.branches.map((branch) => branch.name).join(', '));
    const groups = groupClosures(closures.items);

    return (
        <Section title={t('branchClosures.title')} caption={t('branchClosures.hint')} testID="branch-closures">
            {branches.length > 1 ? (
                <ChipGroup
                    layout="wrap"
                    options={[{ key: ALL, label: t('branchClosures.all') }, ...branches.map((branch) => ({ key: branch.id, label: branch.name }))]}
                    value={branchId}
                    onChange={(value) => { clear(); setBranchId(value); }}
                    disabled={busy}
                    accessibilityLabel={t('branchClosures.branch')}
                    testID="branch-closures-branch"
                />
            ) : null}
            <DateRangeField
                from={range.from}
                to={to}
                onChange={(value) => { clear(); setRange(value); }}
                minDate={today}
                timeZone={timezone}
                fromLabel={t('branchClosures.from')}
                toLabel={t('branchClosures.to')}
                disabled={busy}
                testID="branch-closures-dates"
            />
            <Input
                label={t('branchClosures.note')}
                placeholder={t('branchClosures.notePlaceholder')}
                value={note}
                onChangeText={(value) => { clear(); setNote(value); }}
                maxLength={CLOSURE_NOTE_MAX}
                editable={!busy}
                testID="branch-closures-note"
            />
            <Button title={t('branchClosures.next')} onPress={() => void submit()} disabled={busy} loading={busy} fullWidth testID="branch-closures-next" />
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <ScheduleConflictList bizId={bizId} conflicts={conflicts} timezone={timezone} withStaff onCloseLater={() => void close(true)} busy={busy} />
            {notice ? <FeedbackBanner variant="success" message={notice} compact /> : null}

            <Text style={styles.strong} accessibilityRole="header">{t('branchClosures.listTitle')}</Text>
            {groups.length === 0 ? <Text style={ui.muted}>{t('branchClosures.empty')}</Text> : groups.map((group) => (
                <ItemCard
                    key={group.key}
                    testID={`branch-closure-${group.ids[0]}`}
                    actions={<Button title={t('branchClosures.open')} onPress={() => void open(group)} disabled={busy} variant="outline" size="sm" testID={`branch-closure-open-${group.ids[0]}`} />}
                >
                    <View style={styles.row}>
                        <Text style={[styles.strong, styles.dates]}>{dates(group)}</Text>
                        {group.from <= today ? <StatusPill label={t('branchClosures.now')} tone="warning" /> : null}
                    </View>
                    {branches.length > 1 ? <Text style={ui.body}>{groupName(group)}</Text> : null}
                    {group.note ? <Text style={ui.muted}>{group.note}</Text> : null}
                </ItemCard>
            ))}
        </Section>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
    strong: { ...typeScale.bodyStrong, color: colors.text.primary },
    dates: { flexShrink: 1 },
});
