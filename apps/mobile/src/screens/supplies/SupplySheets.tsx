import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { SUPPLY_LIMITS, type SupplyItem, type SupplyUrgency } from '@shared-client/supplies';

import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import FormField from '../../components/ui/FormField';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Sheet from '../../components/ui/Sheet';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { supplyItemLines, urgencyLabel } from '../../lib/supplies';
import { suggestSupplyNames, suppliesKeys, type SuppliesActor } from './api';

export type SupplyItemDraft = { name: string; qty: string; note: string; urgency: SupplyUrgency };

const EMPTY: SupplyItemDraft = { name: '', qty: '', note: '', urgency: 'none' };
const URGENCIES: SupplyUrgency[] = ['out', 'low', 'none'];
/** Suggestions are asked after the user stops typing for a moment (ARCH_REVIEW nits: 250 ms). */
export const SUGGEST_DEBOUNCE_MS = 250;

function useDebounced(value: string, delay: number): string {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(value), delay);
        return () => clearTimeout(timer);
    }, [value, delay]);
    return debounced;
}

/**
 * Add or edit one item: the name (with names this business bought before, while adding), the urgency
 * «Закончилось / Заканчивается / Не срочно», the quantity and a note. `item` set = edit.
 */
export function SupplyItemSheet({ visible, item, actor, branchId, busy, onClose, onSubmit }: {
    visible: boolean;
    item: SupplyItem | null;
    actor: SuppliesActor;
    branchId: string;
    busy: boolean;
    onClose: () => void;
    onSubmit: (draft: SupplyItemDraft) => void;
}) {
    const { t } = useLanguage();
    const [draft, setDraft] = useState<SupplyItemDraft>(EMPTY);
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (!visible) return;
        setTouched(false);
        setDraft(item ? { name: item.name, qty: item.qty ?? '', note: item.note ?? '', urgency: item.urgency } : EMPTY);
    }, [visible, item]);

    const query = useDebounced(draft.name.trim(), SUGGEST_DEBOUNCE_MS);
    const suggestions = useQuery({
        queryKey: suppliesKeys.suggest(actor, branchId, query.toLowerCase()),
        queryFn: () => suggestSupplyNames(actor, branchId, query),
        enabled: visible && !item && query.length > 0,
        staleTime: 60_000,
        retry: false,
    });
    const names = (suggestions.data ?? [])
        .filter((name) => name.toLowerCase() !== draft.name.trim().toLowerCase())
        .slice(0, SUPPLY_LIMITS.suggestionsMax);

    const name = draft.name.trim();
    const nameError = touched && !name ? t('supplies.form.nameRequired') : undefined;
    const submit = () => {
        setTouched(true);
        if (!name) return;
        onSubmit({ ...draft, name, qty: draft.qty.trim(), note: draft.note.trim() });
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={item ? t('supplies.form.editTitle') : t('supplies.form.addTitle')}
            scrollable
            testID="supply-item-sheet"
        >
            <View style={styles.form}>
                <FormField
                    label={t('supplies.form.name')}
                    required
                    value={draft.name}
                    onChangeText={(value) => setDraft((current) => ({ ...current, name: value }))}
                    maxLength={SUPPLY_LIMITS.nameMax}
                    placeholder={t('supplies.form.namePlaceholder')}
                    error={nameError}
                    autoFocus={!item}
                    returnKeyType="done"
                    testID="supply-form-name"
                />
                {names.length ? (
                    <View style={styles.suggestions}>
                        <Text style={styles.caption}>{t('supplies.form.suggestions')}</Text>
                        <ChipGroup<string>
                            layout="wrap"
                            options={names.map((value) => ({ key: value, label: value }))}
                            value={null}
                            onChange={(value) => setDraft((current) => ({ ...current, name: value }))}
                            accessibilityLabel={t('supplies.form.suggestions')}
                            testID="supply-form-suggestions"
                        />
                    </View>
                ) : null}
                <Text style={styles.caption}>{t('supplies.form.urgency')}</Text>
                <ChipGroup<SupplyUrgency>
                    layout="wrap"
                    options={URGENCIES.map((key) => ({ key, label: urgencyLabel(key, t) }))}
                    value={draft.urgency}
                    onChange={(urgency) => setDraft((current) => ({ ...current, urgency }))}
                    accessibilityLabel={t('supplies.form.urgency')}
                    testID="supply-form-urgency"
                />
                <FormField
                    label={t('supplies.form.qty')}
                    value={draft.qty}
                    onChangeText={(value) => setDraft((current) => ({ ...current, qty: value }))}
                    maxLength={SUPPLY_LIMITS.qtyMax}
                    placeholder={t('supplies.form.qtyPlaceholder')}
                    containerStyle={styles.spaced}
                    testID="supply-form-qty"
                />
                <FormField
                    label={t('supplies.form.note')}
                    value={draft.note}
                    onChangeText={(value) => setDraft((current) => ({ ...current, note: value }))}
                    maxLength={SUPPLY_LIMITS.noteMax}
                    placeholder={t('supplies.form.notePlaceholder')}
                    multiline
                    testID="supply-form-note"
                />
                <Button
                    title={item ? t('supplies.form.save') : t('supplies.form.add')}
                    onPress={submit}
                    loading={busy}
                    disabled={busy}
                    fullWidth
                    testID="supply-form-submit"
                />
            </View>
        </Sheet>
    );
}

export type SupplyItemAction = 'bought' | 'unmark' | 'not_found' | 'edit' | 'remove' | 'restore' | 'also';

/** What one viewer may do with one item (SPEC §2, CONTRACT §10.4, ARCH_REVIEW I2/I10). */
export function supplyItemActions(item: SupplyItem, viewer: { canManage: boolean; canAdd: boolean; roundDone?: boolean }): SupplyItemAction[] {
    if (viewer.roundDone || item.status === 'carried') return [];
    if (viewer.canManage) {
        switch (item.status) {
            case 'pending':
                return ['bought', 'not_found', 'edit', 'remove'];
            case 'bought':
            case 'not_found':
                return ['unmark', item.status === 'bought' ? 'not_found' : 'bought', 'remove'];
            case 'removed':
                return ['restore'];
            default:
                return [];
        }
    }
    // A master: own pending items (edit, remove) and their restore; «Тоже нужно» on someone else's pending one.
    if (!viewer.canAdd) return [];
    if (item.isOwn) {
        if (item.status === 'pending') return ['edit', 'remove'];
        if (item.status === 'removed') return ['restore'];
        return [];
    }
    return item.status === 'pending' ? ['also'] : [];
}

const ACTION_LOOK: Record<SupplyItemAction, { icon: keyof typeof Ionicons.glyphMap; key: MobileI18nKey }> = {
    bought: { icon: 'checkmark-circle-outline', key: 'supplies.actions.bought' },
    unmark: { icon: 'arrow-undo-outline', key: 'supplies.actions.unmark' },
    not_found: { icon: 'search-outline', key: 'supplies.actions.notFound' },
    edit: { icon: 'create-outline', key: 'supplies.actions.edit' },
    remove: { icon: 'trash-outline', key: 'supplies.actions.remove' },
    restore: { icon: 'refresh-outline', key: 'supplies.actions.restore' },
    also: { icon: 'hand-right-outline', key: 'supplies.actions.also' },
};

/** The actions of one item as a short list in a sheet. */
export function SupplyActionsSheet({ item, actions, onClose, onAction }: {
    item: SupplyItem | null;
    actions: SupplyItemAction[];
    onClose: () => void;
    onAction: (item: SupplyItem, action: SupplyItemAction) => void;
}) {
    const { t } = useLanguage();
    return (
        <Sheet visible={!!item && actions.length > 0} onClose={onClose} title={item?.name} testID="supply-actions-sheet">
            {item ? (
                <View style={styles.actions}>
                    {supplyItemLines(item, t).map((line, index) => <Text key={index} style={styles.caption}>{line}</Text>)}
                    <ListGroup inset>
                        {actions.map((action) => (
                            <ListRow
                                key={action}
                                icon={ACTION_LOOK[action].icon}
                                iconTone={action === 'remove' ? 'danger' : action === 'bought' ? 'success' : 'accent'}
                                title={t(ACTION_LOOK[action].key)}
                                destructive={action === 'remove'}
                                chevron={false}
                                onPress={() => onAction(item, action)}
                                testID={`supply-action-${action}`}
                            />
                        ))}
                    </ListGroup>
                </View>
            ) : null}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    form: { gap: space.sm, paddingBottom: space.lg },
    suggestions: { gap: space.xs, marginTop: -space.sm, marginBottom: space.sm },
    caption: { ...typeScale.callout, color: colors.text.secondary },
    spaced: { marginTop: space.md },
    actions: { gap: space.md, paddingBottom: space.lg },
});
