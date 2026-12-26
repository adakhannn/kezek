import { StyleSheet, Text, View } from 'react-native';

import Card from '../../../components/ui/Card';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { ui } from '../opsKit/ui';
import type { KezekMonthStats } from './overviewData';

const ITEMS: { key: 'onlineBookings' | 'newClients' | 'reviews'; label: MobileI18nKey }[] = [
    { key: 'onlineBookings', label: 'ops.home.kezekMonth.online' },
    { key: 'newClients', label: 'ops.home.kezekMonth.newClients' },
    { key: 'reviews', label: 'ops.home.kezekMonth.reviews' },
];

/**
 * «Kelchi в этом месяце» (audit P18), the website's KezekMonthCard: what the service brought since the 1st of
 * the month in the business time zone. The numbers come with GET /api/dashboard/overview; the server sends null
 * when it could not read them, and an older server sends nothing: no card then, never zeros.
 */
export function KezekMonthCard({ stats }: { stats: KezekMonthStats | null | undefined }) {
    const { t } = useLanguage();
    if (!stats || ITEMS.some((item) => typeof stats[item.key] !== 'number')) return null;
    return (
        <Card variant="plain" padding="md" style={styles.card} testID="overview-kezek-month">
            <Text style={ui.overline} accessibilityRole="header">{t('ops.home.kezekMonth.title')}</Text>
            <View style={styles.row}>
                {ITEMS.map((item) => (
                    <View
                        key={item.key}
                        style={styles.item}
                        accessible
                        accessibilityLabel={`${t(item.label)}: ${stats[item.key]}`}
                        testID={`overview-kezek-month-${item.key}`}
                    >
                        <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{String(stats[item.key])}</Text>
                        <Text style={styles.label}>{t(item.label)}</Text>
                    </View>
                ))}
            </View>
            <Text style={ui.hint}>{t('ops.home.kezekMonth.hint')}</Text>
        </Card>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.md },
    row: { flexDirection: 'row', gap: space.sm },
    item: { flex: 1, minWidth: 0, gap: space.xxs },
    value: { ...typeScale.metric, color: colors.text.primary },
    label: { ...typeScale.caption, color: colors.text.secondary },
});
