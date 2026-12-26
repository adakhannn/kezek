import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StyleSheet, Text } from 'react-native';

import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Section from '../../components/ui/Section';
import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { rankingPlaceLine } from '../../lib/ratingText';
import type { RootStackParamList } from '../../navigation/types';
import { rankingKeys, rankingsApi, type StaffRankingState } from '../rankings/rankingsApi';

/**
 * The master's part of the Kelchi ranking (docs/RATINGS_V2.md §3), as the website's staff cabinet:
 * the consent switch «Участвовать в рейтинге лучших мастеров Kelchi» and the master's places.
 * GET/POST /api/staff/ranking-consent with the master's card. Shown only when the answer says
 * rankingsOpen (audit P2: the business's city has a public top); while loading, after a failure or
 * on an older server without the field the block stays hidden, as the website's card.
 */
export function StaffRankingBlock({ staffId }: { staffId: string }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const queryClient = useQueryClient();
    const key = rankingKeys.staff(staffId);
    const query = useQuery({ queryKey: key, queryFn: () => rankingsApi.staffState(staffId) });

    const consent = useMutation({
        mutationFn: (optIn: boolean) => rankingsApi.setStaffConsent(staffId, optIn),
        onMutate: async (optIn) => {
            await queryClient.cancelQueries({ queryKey: key });
            const previous = queryClient.getQueryData<StaffRankingState>(key);
            if (previous) queryClient.setQueryData<StaffRankingState>(key, { ...previous, optIn });
            return { previous };
        },
        onError: (_error, _optIn, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous);
            showToast(t('ratings.staff.saveError'), 'error');
        },
        onSuccess: (data) => {
            queryClient.setQueryData<StaffRankingState>(key, (current) => (current ? { ...current, optIn: !!data.optIn } : current));
            showToast(t('ratings.staff.saved'), 'success');
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: key });
        },
    });

    if (query.data?.rankingsOpen !== true) return null;

    return (
        <Section title={t('ratings.staff.title')} testID="staff-ranking">
            {query.isError ? (
                <ErrorState compact title={t('ratings.staff.loadError')} onRetry={() => void query.refetch()} />
            ) : (
                <>
                    <ListGroup inset>
                        <ListRow
                            icon="trophy-outline"
                            title={t('ratings.staff.consent')}
                            numberOfLines={4}
                            switchValue={query.data.optIn}
                            onSwitchChange={(value) => consent.mutate(value)}
                            disabled={consent.isPending}
                            testID="staff-ranking-consent"
                        />
                    </ListGroup>
                    {query.data.businessOptOut ? (
                        <FeedbackBanner variant="warning" message={t('ratings.staff.businessOptOut')} compact />
                    ) : null}
                    <Text style={styles.subtitle}>{t('ratings.staff.places')}</Text>
                    <ListGroup inset>
                        {query.data.places.length === 0 ? (
                            <ListRow icon="ribbon-outline" iconTone="neutral" title={t('ratings.staff.noPlaces')} numberOfLines={3} />
                        ) : (
                            query.data.places.map((place) => (
                                <ListRow
                                    key={`${place.period_kind}:${place.period_start}:${place.city}:${place.specialty}`}
                                    icon="ribbon-outline"
                                    iconTone="warning"
                                    title={rankingPlaceLine(t, place)}
                                    numberOfLines={2}
                                />
                            ))
                        )}
                        <ListRow
                            icon="podium-outline"
                            title={t('ratings.staff.openTop')}
                            onPress={() => navigation.navigate('TopMasters')}
                            testID="staff-ranking-open-top"
                        />
                    </ListGroup>
                </>
            )}
        </Section>
    );
}

const styles = StyleSheet.create({
    subtitle: { ...typeScale.callout, color: colors.text.secondary },
});
