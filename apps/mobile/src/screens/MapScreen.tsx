import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';

import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import ChipGroup from '../components/ui/ChipGroup';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import MotionPressable from '../components/ui/MotionPressable';
import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { elevation, layout, radii, space, typeScale } from '../constants/theme';
import { useToast } from '../contexts/ToastContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useLanguage } from '../i18n';
import { apiRequest } from '../lib/api';
import { mapPageMayLoad, yandexMapsLang } from '../lib/yandexMaps/shared';
import { useYandexMapsSetup } from '../lib/yandexMaps/useYandexMapsSetup';
import type { RootStackParamList } from '../navigation/types';
import {
    ALL_CATEGORIES,
    branchCardActions,
    branchMapCategories,
    buildBranchMapCommand,
    filterBranchesByCategory,
    markersCommand,
    normalizeBranchMapRows,
    parseBranchMapMessage,
    type BranchMapCommand,
    type BranchMapItem,
} from './map/branchMapBridge';
import { buildBranchMapHtml } from './map/branchMapHtml';

type MapScreenNavigation = NativeStackNavigationProp<RootStackParamList, 'Map'>;

type PageStatus = 'loading' | 'ready' | 'error';

export const BRANCHES_MAP_QUERY_KEY = ['branches-map'] as const;

function FloatingIconButton({ icon, label, onPress, busy, disabled, testID }: {
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    onPress: () => void;
    busy?: boolean;
    disabled?: boolean;
    testID?: string;
}) {
    return (
        <MotionPressable
            onPress={onPress}
            disabled={busy || disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ busy: !!busy, disabled: !!disabled }}
            style={styles.iconButton}
            testID={testID}
        >
            {busy ? <ActivityIndicator color={colors.text.primary} /> : <Ionicons name={icon} size={22} color={colors.text.primary} />}
        </MotionPressable>
    );
}

/**
 * The client map of salons: a full-screen Yandex map (the website's /map without its page chrome)
 * with clustered markers; filters, "my location" and the card of a chosen salon are native.
 */
export default function MapScreen() {
    const navigation = useNavigation<MapScreenNavigation>();
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const insets = useContext(SafeAreaInsetsContext);
    const network = useNetworkStatus();
    const { apiKey, keyLoading, baseUrl } = useYandexMapsSetup();
    const webViewRef = useRef<React.ElementRef<typeof WebView>>(null);

    const branchesQuery = useQuery({
        queryKey: BRANCHES_MAP_QUERY_KEY,
        queryFn: async () => normalizeBranchMapRows(await apiRequest<unknown>('/branches/map')),
        staleTime: 5 * 60 * 1000,
    });
    const branches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);

    const [status, setStatus] = useState<PageStatus>('loading');
    const [reloadKey, setReloadKey] = useState(0);
    const [categoryId, setCategoryId] = useState<string>(ALL_CATEGORIES);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [locating, setLocating] = useState(false);
    const [cardHeight, setCardHeight] = useState(0);

    const categories = useMemo(() => branchMapCategories(branches, locale), [branches, locale]);
    // A category that disappeared after a refresh falls back to "Все".
    const activeCategory = categoryId === ALL_CATEGORIES || categories.some((c) => c.id === categoryId) ? categoryId : ALL_CATEGORIES;
    const visible = useMemo(() => filterBranchesByCategory(branches, activeCategory), [branches, activeCategory]);
    const selected: BranchMapItem | null = useMemo(
        () => (selectedId ? visible.find((branch) => branch.id === selectedId) ?? null : null),
        [selectedId, visible],
    );

    const html = useMemo(() => (apiKey ? buildBranchMapHtml({
        apiKey,
        lang: yandexMapsLang(locale),
        background: colors.surface.page,
        accent: colors.accent.indigo,
        selectedAccent: colors.accent.pink,
        ring: colors.text.light,
        userDot: colors.status.info,
        dark: true,
    }) : null), [apiKey, locale]);

    // A new page (language, key) starts loading again; so does one that comes back after offline.
    useEffect(() => { setStatus('loading'); }, [html, network.isOffline]);

    const send = useCallback((command: BranchMapCommand) => {
        webViewRef.current?.injectJavaScript?.(buildBranchMapCommand(command));
    }, []);

    // The page gets the markers of the visible branches whenever it is (re)ready or the filter changes.
    const selectedRef = useRef(selectedId);
    selectedRef.current = selectedId;
    useEffect(() => {
        if (status !== 'ready' || !branchesQuery.data) return;
        send(markersCommand(visible, true));
        const current = selectedRef.current;
        if (current && visible.some((branch) => branch.id === current)) send({ type: 'select', id: current });
    }, [status, visible, branchesQuery.data, send]);

    // A salon hidden by the filter closes its card.
    useEffect(() => {
        if (selectedId && !selected) setSelectedId(null);
    }, [selectedId, selected]);

    const closeCard = useCallback(() => {
        setSelectedId(null);
        send({ type: 'select', id: null });
    }, [send]);

    // Android back closes the card first, then leaves the map.
    useFocusEffect(useCallback(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (!selectedRef.current) return false;
            closeCard();
            return true;
        });
        return () => subscription.remove();
    }, [closeCard]));

    const handleMessage = useCallback((event: WebViewMessageEvent) => {
        const message = parseBranchMapMessage(event.nativeEvent.data);
        if (!message) return;
        switch (message.type) {
            case 'ready':
                setStatus('ready');
                break;
            case 'error':
                setStatus('error');
                break;
            case 'select':
                setSelectedId(message.id);
                break;
            case 'mapTap':
                if (selectedRef.current) closeCard();
                break;
        }
    }, [closeCard]);

    const reloadPage = useCallback(() => {
        setStatus('loading');
        setReloadKey((key) => key + 1);
    }, []);

    const retryAll = useCallback(() => {
        if (branchesQuery.isError) void branchesQuery.refetch();
        reloadPage();
    }, [branchesQuery, reloadPage]);

    const locate = async () => {
        setLocating(true);
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (permission.status !== 'granted') {
                showToast(t('booking.map.locationDenied'), 'info');
                return;
            }
            const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
            send({ type: 'showUser', lat: position.coords.latitude, lon: position.coords.longitude });
        } catch {
            showToast(t('booking.map.locationFailed'), 'warning');
        } finally {
            setLocating(false);
        }
    };

    const toList = () => navigation.navigate('Main', { screen: 'Home' });

    const bottomInset = insets?.bottom ?? 0;

    let blocker: React.ReactNode = null;
    if (!keyLoading && !apiKey) {
        blocker = (
            <EmptyState
                icon="map-outline"
                title={t('booking.map.unavailableTitle')}
                message={t('booking.map.noKeyMessage')}
                action={<Button title={t('booking.map.toList')} onPress={toList} variant="outline" fullWidth testID="map-to-list" />}
            />
        );
    } else if (network.isOffline) {
        blocker = (
            <ErrorState
                title={t('booking.map.offlineTitle')}
                message={t('booking.map.offlineMessage')}
                retryLabel={t('booking.retry')}
                onRetry={retryAll}
                testID="map-offline"
            />
        );
    } else if (branchesQuery.isError) {
        blocker = (
            <ErrorState
                title={t('booking.map.listError')}
                message={t('booking.checkConnection')}
                retryLabel={t('booking.retry')}
                onRetry={retryAll}
                testID="map-list-error"
            />
        );
    } else if (branchesQuery.data && branches.length === 0) {
        blocker = (
            <EmptyState
                icon="map-outline"
                title={t('booking.map.emptyTitle')}
                message={t('booking.map.emptyMessage')}
                action={<Button title={t('booking.map.toList')} onPress={toList} variant="outline" fullWidth testID="map-to-list" />}
            />
        );
    } else if (status === 'error') {
        blocker = (
            <ErrorState
                title={t('booking.map.loadError')}
                message={t('booking.checkConnection')}
                retryLabel={t('booking.retry')}
                onRetry={reloadPage}
                testID="map-page-error"
            />
        );
    }

    const loading = !blocker && (keyLoading || branchesQuery.isLoading || status === 'loading');
    const ready = !blocker && !loading;

    return (
        <View style={styles.container} testID="map-screen">
            {blocker ? (
                <View style={[styles.blocker, { paddingBottom: bottomInset }]}>{blocker}</View>
            ) : (
                <>
                    {html ? (
                        <WebView
                            key={reloadKey}
                            ref={webViewRef}
                            source={{ html, baseUrl }}
                            originWhitelist={['*']}
                            onMessage={handleMessage}
                            onError={() => setStatus('error')}
                            onShouldStartLoadWithRequest={(request) => mapPageMayLoad(request, baseUrl, (url) => { void Linking.openURL(url); })}
                            javaScriptEnabled
                            domStorageEnabled
                            setSupportMultipleWindows={false}
                            overScrollMode="never"
                            bounces={false}
                            style={styles.webView}
                            testID="mobile-map-webview"
                        />
                    ) : null}

                    {loading ? (
                        <View style={styles.loadingOverlay} pointerEvents="none">
                            <View style={styles.loadingPill} accessibilityRole="progressbar" accessibilityLabel={t('booking.map.loading')}>
                                <ActivityIndicator color={colors.tone.accent.fg} />
                                <Text style={styles.loadingText}>{t('booking.map.loading')}</Text>
                            </View>
                        </View>
                    ) : null}

                    {ready && categories.length > 0 ? (
                        <View style={styles.filters} pointerEvents="box-none">
                            <ChipGroup
                                options={[
                                    { key: ALL_CATEGORIES, label: t('booking.map.allCategories'), count: branches.length },
                                    ...categories.map((category) => ({ key: category.id, label: category.label, count: category.count })),
                                ]}
                                value={activeCategory}
                                onChange={setCategoryId}
                                accessibilityLabel={t('booking.map.categories')}
                                testID="map-category"
                            />
                        </View>
                    ) : null}

                    {ready ? (
                        <View
                            style={[styles.locate, { bottom: (selected ? cardHeight : bottomInset) + space.lg }]}
                            pointerEvents="box-none"
                        >
                            <FloatingIconButton
                                icon="locate"
                                label={t('booking.map.locate')}
                                onPress={() => void locate()}
                                busy={locating}
                                testID="map-locate"
                            />
                        </View>
                    ) : null}

                    {ready && selected ? (
                        <BranchCard
                            branch={selected}
                            bottomInset={bottomInset}
                            onLayout={setCardHeight}
                            onClose={closeCard}
                            onBook={(target) => navigation.navigate('Booking', target)}
                            onOpenBusiness={(target) => navigation.navigate('Business', target)}
                            onRoute={(url) => { void Linking.openURL(url); }}
                        />
                    ) : null}
                </>
            )}
        </View>
    );
}

function BranchCard({ branch, bottomInset, onLayout, onClose, onBook, onOpenBusiness, onRoute }: {
    branch: BranchMapItem;
    bottomInset: number;
    onLayout: (height: number) => void;
    onClose: () => void;
    onBook: (target: { slug: string; branch: string; previewName?: string }) => void;
    onOpenBusiness: (target: { slug: string; previewName?: string }) => void;
    onRoute: (url: string) => void;
}) {
    const { t } = useLanguage();
    const actions = branchCardActions(branch);
    const routeButton = actions.directionsUrl ? (
        <View style={styles.cardButton}>
            <Button
                title={t('booking.map.route')}
                onPress={() => { if (actions.directionsUrl) onRoute(actions.directionsUrl); }}
                variant="outline"
                fullWidth
                leadingIcon={<Ionicons name="navigate-outline" size={18} color={colors.text.primary} />}
                testID="map-card-route"
            />
        </View>
    ) : null;

    return (
        <View
            style={[styles.card, { paddingBottom: bottomInset + space.lg }]}
            onLayout={(event) => onLayout(event.nativeEvent.layout.height)}
            testID="map-branch-card"
        >
            <View style={styles.cardHeader}>
                <View style={styles.cardTitle}>
                    {branch.categoryName ? <Badge label={branch.categoryName} tone="accent" testID="map-card-category" /> : null}
                    <Text style={styles.businessName} numberOfLines={2} accessibilityRole="header">
                        {branch.businessName || branch.branchName}
                    </Text>
                    {branch.branchName && branch.businessName ? (
                        <Text style={styles.branchName} numberOfLines={1}>{branch.branchName}</Text>
                    ) : null}
                </View>
                <MotionPressable
                    onPress={onClose}
                    accessibilityRole="button"
                    accessibilityLabel={t('booking.map.closeCard')}
                    hitSlop={space.sm}
                    style={styles.closeButton}
                    testID="map-card-close"
                >
                    <Ionicons name="close" size={22} color={colors.text.secondary} />
                </MotionPressable>
            </View>

            {branch.address ? (
                <View style={styles.addressRow}>
                    <Ionicons name="location-outline" size={18} color={colors.text.secondary} />
                    <Text style={styles.address} numberOfLines={2}>{branch.address}</Text>
                </View>
            ) : null}

            {actions.booking ? (
                <>
                    <Button
                        title={t('booking.map.book')}
                        onPress={() => { if (actions.booking) onBook(actions.booking); }}
                        size="lg"
                        fullWidth
                        testID="map-card-book"
                    />
                    <View style={styles.cardRow}>
                        <View style={styles.cardButton}>
                            <Button
                                title={t('booking.map.businessPage')}
                                onPress={() => { if (actions.business) onOpenBusiness(actions.business); }}
                                variant="outline"
                                fullWidth
                                testID="map-card-business"
                            />
                        </View>
                        {routeButton}
                    </View>
                </>
            ) : (
                <>
                    <Text style={styles.noBooking}>{t('booking.map.noBooking')}</Text>
                    {routeButton ? <View style={styles.cardRow}>{routeButton}</View> : null}
                </>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface.page },
    webView: { flex: 1, backgroundColor: colors.surface.page },
    blocker: { flex: 1, justifyContent: 'center', paddingHorizontal: layout.gutter },
    loadingOverlay: {
        ...StyleSheet.absoluteFillObject,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.overlay,
    },
    loadingPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.xl,
        paddingVertical: space.md,
        borderRadius: radii.pill,
        backgroundColor: colors.surface.card,
        ...elevation.floating,
    },
    loadingText: { ...typeScale.callout, color: colors.text.primary },
    filters: { position: 'absolute', top: space.sm, left: 0, right: 0, paddingHorizontal: layout.gutter },
    locate: { position: 'absolute', right: layout.gutter },
    iconButton: {
        width: MIN_TOUCH_TARGET + space.xs,
        height: MIN_TOUCH_TARGET + space.xs,
        borderRadius: radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.card,
        ...elevation.floating,
    },
    card: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: space.lg,
        paddingHorizontal: layout.gutter,
        gap: space.md,
        borderTopLeftRadius: radii.xl,
        borderTopRightRadius: radii.xl,
        backgroundColor: colors.surface.card,
        ...elevation.floating,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    cardTitle: { flex: 1, gap: space.xs, alignItems: 'flex-start' },
    businessName: { ...typeScale.headline, color: colors.text.primary },
    branchName: { ...typeScale.callout, color: colors.text.secondary },
    closeButton: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center', marginTop: -space.sm, marginRight: -space.sm },
    addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
    address: { ...typeScale.body, color: colors.text.secondary, flex: 1 },
    noBooking: { ...typeScale.callout, color: colors.text.tertiary },
    cardRow: { flexDirection: 'row', gap: space.sm },
    cardButton: { flex: 1 },
});
