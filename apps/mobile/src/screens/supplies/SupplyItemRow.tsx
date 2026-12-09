import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { SupplyItem } from '@shared-client/supplies';

import Badge from '../../components/ui/Badge';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { supplyItemLines, urgencyLabel } from '../../lib/supplies';

/**
 * One line of «Закупки»: the name (struck through when bought, dimmed when not found), quantity and who asked,
 * the note, the urgency and the «перенесено» / «добавлено сейчас» / «ждёт связи» marks. `checklist` draws a
 * check box the manager taps to mark it bought; `onMore` opens the item's actions.
 */
export default function SupplyItemRow({ item, checklist, queued, onPress, onMore, disabled, testID }: {
    item: SupplyItem;
    checklist?: boolean;
    /** A mark of this item waits in the offline queue. */
    queued?: boolean;
    onPress?: () => void;
    onMore?: () => void;
    disabled?: boolean;
    testID?: string;
}) {
    const { t } = useLanguage();
    const bought = item.status === 'bought';
    const notFound = item.status === 'not_found';
    const removed = item.status === 'removed';
    const lines = supplyItemLines(item, t);
    const marks = [
        item.urgency !== 'none' ? urgencyLabel(item.urgency, t) : null,
        bought ? t('supplies.status.bought') : null,
        notFound ? t('supplies.status.notFound') : null,
        removed ? t('supplies.status.removed') : null,
        item.carried ? t('supplies.carried') : null,
        item.addedWhileShopping ? t('supplies.addedNow') : null,
        queued ? t('supplies.queue.waiting') : null,
    ].filter((mark): mark is string => !!mark);
    const label = [item.name, ...lines, ...marks].join(', ');

    const body = (
        <>
            {checklist ? (
                <Ionicons
                    name={bought ? 'checkmark-circle' : notFound ? 'close-circle-outline' : 'ellipse-outline'}
                    size={24}
                    color={bought ? colors.tone.success.fg : notFound ? colors.text.tertiary : colors.text.secondary}
                />
            ) : null}
            <View style={styles.body}>
                <Text style={[styles.name, bought || removed ? styles.struck : null, notFound ? styles.dim : null]} numberOfLines={2}>
                    {item.name}
                </Text>
                {lines.map((line, index) => (
                    <Text key={index} style={styles.line} numberOfLines={index === 0 ? 1 : 3}>{line}</Text>
                ))}
                {item.urgency !== 'none' || item.carried || item.addedWhileShopping || queued || notFound ? (
                    <View style={styles.badges}>
                        {item.urgency === 'out' ? <Badge label={urgencyLabel('out', t)} tone="danger" /> : null}
                        {item.urgency === 'low' ? <Badge label={urgencyLabel('low', t)} tone="warning" /> : null}
                        {notFound ? <Badge label={t('supplies.status.notFound')} tone="neutral" /> : null}
                        {item.carried ? <Badge label={t('supplies.carried')} tone="info" /> : null}
                        {item.addedWhileShopping ? <Badge label={t('supplies.addedNow')} tone="accent" /> : null}
                        {queued ? <Badge label={t('supplies.queue.waiting')} tone="neutral" icon="cloud-offline-outline" /> : null}
                    </View>
                ) : null}
            </View>
        </>
    );

    return (
        <View style={styles.row} testID={testID}>
            {onPress ? (
                <Pressable
                    onPress={onPress}
                    disabled={disabled}
                    accessibilityRole={checklist ? 'checkbox' : 'button'}
                    accessibilityState={checklist ? { checked: bought, disabled: !!disabled } : { disabled: !!disabled }}
                    accessibilityLabel={label}
                    style={({ pressed }) => [styles.main, pressed ? styles.pressed : null, disabled ? styles.disabled : null]}
                    testID={testID ? `${testID}-press` : undefined}
                >
                    {body}
                </Pressable>
            ) : (
                <View style={styles.main} accessible accessibilityLabel={label}>{body}</View>
            )}
            {onMore ? (
                <Pressable
                    onPress={onMore}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityLabel={t('supplies.actions.more', { name: item.name })}
                    hitSlop={space.xs}
                    style={({ pressed }) => [styles.more, pressed ? styles.pressed : null]}
                    testID={testID ? `${testID}-more` : undefined}
                >
                    <Ionicons name="ellipsis-horizontal" size={20} color={colors.text.secondary} />
                </Pressable>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.xs },
    main: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md, minHeight: MIN_TOUCH_TARGET },
    body: { flex: 1, minWidth: 0, gap: space.xxs },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
    struck: { textDecorationLine: 'line-through', color: colors.text.secondary },
    dim: { color: colors.text.tertiary },
    line: { ...typeScale.caption, color: colors.text.secondary },
    badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xxs },
    more: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    pressed: { opacity: colors.interactive.pressedOpacity },
    disabled: { opacity: colors.interactive.disabledOpacity },
});
