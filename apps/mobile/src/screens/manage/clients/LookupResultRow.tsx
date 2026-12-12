import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import Avatar from '../../../components/ui/Avatar';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import ListRow from '../../../components/ui/ListRow';
import { colors } from '../../../constants/colors';
import { space } from '../../../constants/theme';
import { translatePlural, useLanguage } from '../../../i18n';
import type { LookupClient } from './clientMerge';
import { clientDate, clientDisplayName } from './clientsData';

/**
 * One «Из базы» result of the reception (QuickDesk and «Добавить в очередь»): name, contacts, visits and the
 * last visit, the «Гость» badge, «Открыть карточку». A tap on the row picks the client.
 */
export default function LookupResultRow({
    item, selected, disabled, timeZone, onPick, onOpenCard, testID,
}: {
    item: LookupClient;
    selected: boolean;
    disabled?: boolean;
    timeZone?: string | null;
    onPick: () => void;
    onOpenCard?: () => void;
    testID: string;
}) {
    const { t } = useLanguage();
    const name = clientDisplayName(item.name, t);
    const lines = [
        [item.phone, item.email].filter(Boolean).join(' · ') || null,
        item.isClient ? [
            translatePlural(t, 'clientCard.visits', item.visits),
            item.lastVisitAt ? t('clientCard.list.lastVisit', { date: clientDate(item.lastVisitAt, t, timeZone) }) : null,
        ].filter(Boolean).join(' · ') : t('clientCard.lookup.notClient'),
    ].filter((line): line is string => !!line);
    return (
        <ListRow
            leading={<Avatar name={name} size={40} ring={selected} />}
            title={name}
            subtitle={lines.join('\n')}
            subtitleNumberOfLines={lines.length + 1}
            trailing={(
                <View style={styles.trailing}>
                    <View style={styles.marks}>
                        {item.kind === 'guest' ? <StatusPill label={t('clientCard.guest')} tone="neutral" testID={`${testID}-guest`} /> : null}
                        {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.tone.success.fg} /> : null}
                    </View>
                    {onOpenCard ? (
                        <Button
                            title={t('clientCard.lookup.openCard')}
                            onPress={onOpenCard}
                            variant="ghost"
                            size="sm"
                            disabled={disabled}
                            accessibilityLabel={t('clientCard.lookup.openCardA11y', { name })}
                            testID={`${testID}-card`}
                        />
                    ) : null}
                </View>
            )}
            chevron={false}
            onPress={onPick}
            disabled={disabled}
            testID={testID}
        />
    );
}

const styles = StyleSheet.create({
    trailing: { alignItems: 'flex-end', gap: space.xs },
    marks: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
