import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonCard, SkeletonList } from '../../components/ui/Skeleton';
import { layout, space } from '../../constants/theme';
import { translatePlural, useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { FavoriteRow, type FavoriteActions } from './FavoriteRow';
import { useFavoritesList, useFavoriteToggle } from './useFavorites';

type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

/** The home block shows this many saved branches; «Все» opens the full list. */
export const FAVORITES_HOME_SIZE = 6;

/** Open the salon page on the branch, «Записаться» into the booking flow with the branch, remove by the heart. */
export function useFavoriteActions(): FavoriteActions {
    const navigation = useNavigation<RootNavigation>();
    const { toggle } = useFavoriteToggle();
    return useMemo(() => ({
        onOpen: (item) => navigation.navigate('Business', { slug: item.business.slug, previewName: item.business.name, branch: item.branchId }),
        onBook: (target) => navigation.navigate('Booking', { slug: target.slug, previewName: target.name, branch: target.branchId }),
        onRemove: (item) => void toggle(item.branchId, false),
    }), [navigation, toggle]);
}

/**
 * «Избранное» (favorites CONTRACT §5A, the website's /cabinet/favorites): every saved branch, where the
 * client was last first, then the newest added. Loading: skeleton; failed: retry; empty: how to add one.
 */
export default function FavoritesScreen() {
    const { t } = useLanguage();
    const navigation = useNavigation<RootNavigation>();
    const { items, query, loading } = useFavoritesList();
    const actions = useFavoriteActions();

    if (loading) {
        return (
            <Screen testID="favorites-loading">
                <SkeletonList rows={4} />
            </Screen>
        );
    }
    if (query.error && items.length === 0) {
        return (
            <Screen>
                <ErrorState title={t('favorites.loadError')} onRetry={() => void query.refetch()} testID="favorites-error" />
            </Screen>
        );
    }
    if (items.length === 0) {
        return (
            <Screen testID="favorites-empty">
                <EmptyState
                    icon="heart-outline"
                    title={t('favorites.emptyTitle')}
                    message={t('favorites.empty')}
                    action={(
                        <Button
                            title={t('favorites.emptyAction')}
                            onPress={() => navigation.popTo('Main', { screen: 'Home' })}
                            variant="outline"
                            testID="favorites-find"
                        />
                    )}
                />
            </Screen>
        );
    }
    return (
        <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()} testID="favorites-screen">
            <View style={styles.list}>
                {items.map((item) => <FavoriteRow key={item.branchId} item={item} actions={actions} />)}
            </View>
        </Screen>
    );
}

/**
 * The home block «Избранное» (signed in, at least one saved branch): the first six, side by side; «Все»
 * opens the full list. Nothing while loading, after a failure or with the feature off — home has its own
 * content and the cabinet keeps the way in.
 */
export function FavoritesHomeBlock() {
    const { t } = useLanguage();
    const navigation = useNavigation<RootNavigation>();
    const { userId, available, items } = useFavoritesList();
    const actions = useFavoriteActions();
    if (!userId || !available || items.length === 0) return null;
    return (
        <Section
            title={t('favorites.title')}
            actionLabel={t('favorites.all')}
            onAction={() => navigation.navigate('Favorites')}
            testID="favorites-home-block"
        >
            <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.bleedRow} contentContainerStyle={styles.bleedContent}>
                {items.slice(0, FAVORITES_HOME_SIZE).map((item) => (
                    <FavoriteRow key={item.branchId} item={item} actions={actions} compact />
                ))}
            </ScrollView>
        </Section>
    );
}

/** The cabinet's way into «Избранное» with the count; shown whenever the server offers favorites. */
export function FavoritesCabinetEntry() {
    const { t } = useLanguage();
    const navigation = useNavigation<RootNavigation>();
    const { userId, available, items, query } = useFavoritesList();
    if (!userId || !available) return null;
    if (query.isLoading) return <SkeletonCard lines={1} testID="favorites-cabinet-loading" />;
    return (
        <ListGroup inset>
            <ListRow
                icon="heart-outline"
                title={t('favorites.title')}
                subtitle={query.data ? translatePlural(t, 'favorites.count', items.length) : t('favorites.cabinetHint')}
                onPress={() => navigation.navigate('Favorites')}
                testID="cabinet-favorites"
            />
        </ListGroup>
    );
}

const styles = StyleSheet.create({
    list: { gap: space.sm },
    bleedRow: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    bleedContent: { paddingHorizontal: layout.gutter, gap: space.sm },
});
