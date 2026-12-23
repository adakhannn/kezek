import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Dimensions, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import { ListGroup } from '../../components/ui/ListRow';
import Sheet from '../../components/ui/Sheet';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { useLanguage } from '../../i18n';

import { fetchCatalogPage } from './homeCatalog';
import type { SalonRowModel, SpecialtySlug, SpecialtyTile } from './homeAvailability';
import { SalonRow, SalonRowSkeleton } from './SalonSections';
import { ServiceTilesSection } from './ServiceTilesSection';

/** Typing runs the catalogue search after this pause (direction §3.4). */
export const SEARCH_SHEET_DEBOUNCE_MS = 250;
const SHEET_HEIGHT_SHARE = 0.86;

/**
 * Home's search sheet (direction C §3.4): the field with the keyboard up and «Отмена»; under it the
 * last five searches and the service tiles; typing lists matching salons (rows without strips).
 * «Найти» on the keyboard applies the query to the home list and closes the sheet.
 */
export function SearchSheet({ visible, initialQuery, recent, tiles, specialty, onClose, onApply, onPickSpecialty, onOpenSalon }: {
    visible: boolean;
    initialQuery: string;
    recent: readonly string[];
    tiles: readonly SpecialtyTile[];
    specialty: SpecialtySlug | null;
    onClose: () => void;
    onApply: (query: string) => void;
    onPickSpecialty: (slug: SpecialtySlug | null) => void;
    onOpenSalon: (row: SalonRowModel, query: string) => void;
}) {
    const { t } = useLanguage();
    const { audience } = useAudience();
    const [text, setText] = useState(initialQuery);
    const [debounced, setDebounced] = useState(initialQuery.trim());

    useEffect(() => {
        if (visible) {
            setText(initialQuery);
            setDebounced(initialQuery.trim());
        }
    }, [visible, initialQuery]);

    useEffect(() => {
        const timer = setTimeout(() => setDebounced(text.trim()), SEARCH_SHEET_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [text]);

    const results = useQuery({
        queryKey: ['home-search-sheet', debounced, audience],
        queryFn: () => fetchCatalogPage({ search: debounced, audience, page: 1 }),
        enabled: visible && debounced.length > 0,
    });

    const submit = () => onApply(text.trim());
    const height = Dimensions.get('window').height * SHEET_HEIGHT_SHARE;

    return (
        <Sheet visible={visible} onClose={onClose} showClose={false} scrollable={false} testID="home-search-sheet">
            <View style={[styles.body, { height }]}>
                <View style={styles.header}>
                    <View style={styles.field}>
                        <Ionicons name="search" size={20} color={colors.text.tertiary} />
                        <TextInput
                            value={text}
                            onChangeText={setText}
                            autoFocus
                            placeholder={t('discovery.home.searchPlaceholder')}
                            placeholderTextColor={colors.text.tertiary}
                            returnKeyType="search"
                            onSubmitEditing={submit}
                            accessibilityLabel={t('discovery.search.field')}
                            style={styles.input}
                            testID="home-search-input"
                        />
                        {text ? (
                            <Pressable
                                onPress={() => setText('')}
                                accessibilityRole="button"
                                accessibilityLabel={t('booking.home.clearSearch')}
                                style={styles.clear}
                                testID="home-search-clear"
                            >
                                <Ionicons name="close-circle" size={20} color={colors.text.secondary} />
                            </Pressable>
                        ) : null}
                    </View>
                    <Pressable
                        onPress={onClose}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.cancel, pressed ? styles.pressed : null]}
                        testID="home-search-cancel"
                    >
                        <Text style={styles.cancelText}>{t('discovery.search.cancel')}</Text>
                    </Pressable>
                </View>

                <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
                    {debounced ? (
                        <SearchResults
                            loading={results.isLoading}
                            error={results.error && !results.data ? results.error : null}
                            rows={results.data ?? []}
                            onRetry={() => void results.refetch()}
                            onOpen={(row) => onOpenSalon(row, debounced)}
                        />
                    ) : (
                        <>
                            {recent.length > 0 ? (
                                <View style={styles.block}>
                                    <Text style={styles.blockTitle} accessibilityRole="header">{t('discovery.search.recent')}</Text>
                                    <ListGroup>
                                        {recent.map((item) => (
                                            <Pressable
                                                key={item}
                                                onPress={() => onApply(item)}
                                                accessibilityRole="button"
                                                style={({ pressed }) => [styles.recentRow, pressed ? styles.pressed : null]}
                                                testID={`home-search-recent-${item}`}
                                            >
                                                <Ionicons name="time-outline" size={18} color={colors.text.tertiary} />
                                                <Text style={styles.recentText} numberOfLines={1}>{item}</Text>
                                            </Pressable>
                                        ))}
                                    </ListGroup>
                                </View>
                            ) : null}
                            <ServiceTilesSection
                                tiles={tiles}
                                loading={false}
                                value={specialty}
                                onChange={onPickSpecialty}
                                testID="home-search-tiles"
                            />
                            {/* Without recent searches and tiles the sheet would open empty. */}
                            <Text style={styles.hint} testID="home-search-hint">{t('discovery.search.hint')}</Text>
                        </>
                    )}
                </ScrollView>
            </View>
        </Sheet>
    );
}

function SearchResults({ loading, error, rows, onRetry, onOpen }: {
    loading: boolean;
    error: unknown;
    rows: SalonRowModel['business'][];
    onRetry: () => void;
    onOpen: (row: SalonRowModel) => void;
}) {
    const { t } = useLanguage();
    if (loading) {
        return (
            <View style={styles.rows} accessible accessibilityRole="progressbar" accessibilityLabel={t('booking.home.loadingData')}>
                <SalonRowSkeleton />
                <SalonRowSkeleton />
            </View>
        );
    }
    if (error) {
        return (
            <ErrorState
                compact
                title={t('booking.home.loadErrorTitle')}
                message={t('booking.checkConnection')}
                retryLabel={t('booking.retry')}
                onRetry={onRetry}
            />
        );
    }
    if (rows.length === 0) {
        return (
            <EmptyState
                compact
                icon="search"
                title={t('discovery.home.emptyFilteredTitle')}
                message={t('discovery.home.searchEmptyMessage')}
            />
        );
    }
    return (
        <View style={styles.rows}>
            {rows.map((business) => (
                <SalonRow
                    key={business.id}
                    row={{ business, nearest: { kind: 'unknown' }, branchId: null, hasPromotion: false, strip: null }}
                    index={99}
                    onOpen={onOpen}
                    testID={`home-search-result-${business.id}`}
                />
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    body: { gap: space.md },
    header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm },
    field: {
        flex: 1,
        height: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingLeft: space.md,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.light,
        backgroundColor: colors.fill.input,
    },
    input: { ...typeScale.body, flex: 1, color: colors.text.primary, paddingVertical: 0 },
    clear: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    cancel: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: space.xs },
    cancelText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },
    pressed: { opacity: colors.interactive.pressedOpacity },
    scroll: { flex: 1 },
    content: { gap: space.xxl, paddingBottom: space.xxl },
    block: { gap: space.sm },
    blockTitle: { ...typeScale.label, color: colors.text.secondary },
    recentRow: { minHeight: MIN_TOUCH_TARGET + space.xs, flexDirection: 'row', alignItems: 'center', gap: space.md },
    recentText: { ...typeScale.body, color: colors.text.primary, flex: 1 },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    rows: { gap: space.sm },
});
