import { useQuery } from '@tanstack/react-query';

import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import { useLanguage } from '../../../i18n';
import { digestHeadline, fetchWeeklyDigest, weekRangeLabel, weeklyDigestKey } from './weeklyDigestData';

/**
 * The «Итоги недели» card at the top of «Отчёты»: the week and its turnover (bookings when the plan has no money) with
 * the arrow against the week before; a tap opens the digest. Drawn only when there is a digest: while it loads, when
 * there is none yet and when the read fails the card is simply not there, so «Отчёты» never waits for it or breaks.
 */
export function WeeklyDigestCard({ bizId, enabled, onOpen }: { bizId: string; enabled: boolean; onOpen: () => void }) {
    const { t } = useLanguage();
    const query = useQuery({
        queryKey: weeklyDigestKey(bizId),
        queryFn: () => fetchWeeklyDigest(bizId),
        enabled,
        retry: false,
    });
    const digest = query.data?.digest;
    if (!digest) return null;
    const headline = digestHeadline(digest, t);
    return (
        <ListGroup>
            <ListRow
                icon="newspaper-outline"
                title={`${t('reports.digest.title')} · ${weekRangeLabel(digest.week_start, digest.week_end, t.locale)}`}
                subtitle={t(headline.change ? 'reports.digest.card.metric' : 'reports.digest.card.metricNoChange', headline)}
                onPress={onOpen}
                accessibilityHint={t('reports.digest.card.hint')}
                testID="reports-weekly-digest"
            />
        </ListGroup>
    );
}
