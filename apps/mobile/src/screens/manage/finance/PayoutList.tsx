import { Fragment } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatInTimeZone } from 'date-fns-tz';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { formatYmd } from '../../../utils/format';
import { formatMoney } from '../opsKit/money';
import type { PayoutKind, PayoutMethod, StaffPayout } from './payoutsData';

export const PAYOUT_KIND_LABEL: Record<PayoutKind, MobileI18nKey> = {
    payout: 'finance.payouts.kind.payout',
    advance: 'finance.payouts.kind.advance',
    correction: 'finance.payouts.kind.correction',
};

export const PAYOUT_METHOD_LABEL: Record<PayoutMethod, MobileI18nKey> = {
    cash: 'finance.payment.cash',
    card: 'finance.payment.card',
    transfer: 'finance.payment.transfer',
};

/**
 * The payout records of a period, newest first: kind and day, the amount (a negative correction keeps
 * its minus), how it was paid, the reason and who recorded it. Shared by the master and the owner.
 */
export default function PayoutList({ payouts, timeZone, showAuthor = false, testID }: {
    payouts: StaffPayout[];
    timeZone?: string | null;
    showAuthor?: boolean;
    testID?: string;
}) {
    const { t, locale } = useLanguage();
    const tz = resolveBusinessTimeZone(timeZone);
    if (payouts.length === 0) {
        return <Text style={styles.muted} testID={testID ? `${testID}-empty` : undefined}>{t('finance.payouts.historyEmpty')}</Text>;
    }
    return (
        <View style={styles.list} testID={testID}>
            {payouts.map((payout, index) => {
                const day = payout.paidAt ? formatYmd(formatInTimeZone(new Date(payout.paidAt), tz, 'yyyy-MM-dd'), locale) : '';
                const amount = formatMoney(payout.amount, t);
                const kind = t(PAYOUT_KIND_LABEL[payout.kind]);
                const method = t(PAYOUT_METHOD_LABEL[payout.method]);
                return (
                    <Fragment key={payout.id || String(index)}>
                        {index > 0 ? <View style={styles.hairline} /> : null}
                        <View
                            style={styles.row}
                            accessible
                            accessibilityLabel={[kind, day, amount, method, payout.reason].filter(Boolean).join(', ')}
                            testID={`payout-${payout.id}`}
                        >
                            <View style={styles.top}>
                                <Text style={styles.kind} numberOfLines={1}>{kind}</Text>
                                <Text style={[styles.amount, payout.amount < 0 ? styles.negative : null]}>{amount}</Text>
                            </View>
                            <Text style={styles.muted}>{[day, method].filter(Boolean).join(' · ')}</Text>
                            {payout.reason ? <Text style={styles.reason}>{payout.reason}</Text> : null}
                            {showAuthor && payout.createdByName ? (
                                <Text style={styles.muted}>{t('finance.payouts.by', { name: payout.createdByName })}</Text>
                            ) : null}
                        </View>
                    </Fragment>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    list: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg },
    hairline: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border.subtle },
    row: { paddingVertical: space.md, gap: space.xxs },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    kind: { ...typeScale.bodyStrong, color: colors.text.primary, flex: 1 },
    amount: { ...typeScale.bodyStrong, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    negative: { color: colors.tone.danger.fg },
    reason: { ...typeScale.caption, color: colors.text.primary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
});
