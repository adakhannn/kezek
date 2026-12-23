import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { formatVisitDate } from '@shared-client/visitFormat';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import Section from '../../components/ui/Section';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { formatStaffName } from '../../utils/i18n';
import {
    REBOOK_BLOCK_SIZE,
    openRebook,
    rebookServicesText,
    useRebookCandidates,
    type RebookAction,
    type RebookCandidate,
} from '../rebook/rebookApi';

const ACTION_LABEL: Record<RebookAction, MobileI18nKey> = {
    slots: 'cabinet.rebook.action.slots',
    choose_staff: 'cabinet.rebook.action.chooseStaff',
    business_page: 'cabinet.rebook.action.businessPage',
};

/**
 * «Записаться снова» in the client cabinet (docs/REBOOK.md), as the website's RebookBlock: up to three
 * recent distinct (business, master, services) combinations of completed visits. Without completed
 * visits nothing is shown — the history below already says there are none. A failed read hides the block
 * too, as on the website: the history keeps its own error and retry, and pull-to-refresh reads it again.
 * Direction C: cards radius 12; the actions are outline (the screen's one ink button is elsewhere), and
 * «Выбрать время» / «Выбрать мастера» open «Время» through the Booking entry (M4).
 */
export function RebookBlock({ userId }: { userId: string }) {
    const { t } = useLanguage();
    const query = useRebookCandidates(userId);
    const candidates = (query.data ?? []).slice(0, REBOOK_BLOCK_SIZE);

    if (query.isLoading) {
        return (
            <Section title={t('cabinet.rebook.title')} testID="rebook-block-loading">
                <SkeletonCard lines={3} />
            </Section>
        );
    }
    if (query.error || candidates.length === 0) return null;

    return (
        <Section title={t('cabinet.rebook.title')} caption={t('cabinet.rebook.subtitle')} testID="rebook-block">
            {candidates.map((candidate) => (
                <RebookCard key={candidate.booking_id} candidate={candidate} />
            ))}
        </Section>
    );
}

function RebookCard({ candidate }: { candidate: RebookCandidate }) {
    const { t, locale } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const services = rebookServicesText(candidate.services, locale);
    const staffLine = candidate.staff && candidate.staff_available
        ? [formatStaffName(candidate.staff.full_name, locale), candidate.branch?.name].filter(Boolean).join(' • ')
        : null;
    const lastVisit = t('cabinet.rebook.lastVisit', { date: formatVisitDate(candidate.last_visit_at, locale, candidate.business.tz) });
    const actionLabel = t(ACTION_LABEL[candidate.action]);

    return (
        <Card variant="plain" padding="md" style={styles.card} testID={`rebook-candidate-${candidate.booking_id}`}>
            <Text style={styles.business} numberOfLines={1}>{candidate.business.name}</Text>
            {services ? <Text style={styles.services}>{services}</Text> : null}
            {staffLine ? <Text style={styles.meta}>{staffLine}</Text> : null}
            {candidate.action === 'choose_staff' ? (
                <Text style={styles.warning}>
                    {t('booking.rebook.staffUnavailableNamed', { name: candidate.staff ? formatStaffName(candidate.staff.full_name, locale) : t('booking.review.master') })}
                </Text>
            ) : null}
            {candidate.action === 'business_page' ? (
                <Text style={styles.warning}>{t('cabinet.rebook.servicesUnavailable')}</Text>
            ) : null}
            <Text style={styles.meta}>{lastVisit}</Text>
            <View style={styles.action}>
                <Button
                    title={actionLabel}
                    onPress={() => openRebook(navigation, candidate)}
                    variant="outline"
                    size="sm"
                    accessibilityLabel={[actionLabel, candidate.business.name, services].filter(Boolean).join(', ')}
                    testID={`rebook-open-${candidate.booking_id}`}
                />
            </View>
        </Card>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.xxs, borderRadius: radii.card },
    business: { ...typeScale.bodyStrong, color: colors.text.primary },
    services: { ...typeScale.body, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    warning: { ...typeScale.caption, color: colors.tone.warning.fg },
    action: { marginTop: space.sm, alignItems: 'flex-start' },
});
