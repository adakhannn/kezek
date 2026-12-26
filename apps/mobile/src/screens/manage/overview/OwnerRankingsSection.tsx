import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import ErrorState from '../../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { useLanguage } from '../../../i18n';
import { ownerRankingLine } from '../../../lib/ratingText';
import type { RootStackParamList } from '../../../navigation/types';
import { rankingKeys, rankingsApi } from '../../rankings/rankingsApi';

/**
 * «Ваши мастера в рейтинге Kelchi» (docs/RATINGS_V2.md §3), the website's OwnerRankingsCard on the
 * cabinet home: how many masters agreed and their top-10 places of the last 12 months.
 * GET /api/dashboard/rankings (owner and managers). Shown only when the answer says rankingsOpen
 * (audit P2); while loading, after a failure or on an older server the section stays hidden, as the website.
 */
export function OwnerRankingsSection({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const query = useQuery({ queryKey: rankingKeys.owner(bizId), queryFn: () => rankingsApi.ownerState(bizId), enabled: !!bizId });
    const state = query.data;
    if (state?.rankingsOpen !== true) return null;

    return (
        <Section
            title={t('ratings.owner.title')}
            caption={state && !state.optedOut ? t('ratings.owner.consenting', { count: state.consenting, total: state.total }) : undefined}
            testID="owner-rankings"
        >
            {query.isError ? (
                <ErrorState compact title={t('ratings.owner.loadError')} onRetry={() => void query.refetch()} />
            ) : (
                <ListGroup inset>
                    {state.optedOut ? (
                        <ListRow icon="eye-off-outline" iconTone="neutral" title={t('ratings.owner.optedOut')} numberOfLines={3} />
                    ) : state.places.length === 0 ? (
                        <ListRow icon="ribbon-outline" iconTone="neutral" title={t('ratings.owner.empty')} numberOfLines={4} />
                    ) : (
                        state.places.map((place) => (
                            <ListRow
                                key={`${place.staff_id}:${place.period_kind}:${place.period_start}:${place.city}:${place.specialty}`}
                                icon="trophy-outline"
                                iconTone="warning"
                                title={ownerRankingLine(t, place)}
                                numberOfLines={3}
                            />
                        ))
                    )}
                    <ListRow icon="podium-outline" title={t('ratings.staff.openTop')} onPress={() => navigation.navigate('TopMasters')} />
                </ListGroup>
            )}
        </Section>
    );
}
