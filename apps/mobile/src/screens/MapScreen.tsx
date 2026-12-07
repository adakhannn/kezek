import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';

import { AudienceEmptyState, AudienceSwitch } from '../components/AudienceControls';
import SegmentedTabs from '../components/SegmentedTabs';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import ChipGroup from '../components/ui/ChipGroup';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import FeedbackBanner, { type FeedbackBannerVariant } from '../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../components/ui/ListRow';
import MotionPressable from '../components/ui/MotionPressable';
import SalonCover from '../components/ui/SalonCover';
import { SkeletonList } from '../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { elevation, layout, radii, space, typeScale } from '../constants/theme';
import { useAudience } from '../contexts/AudienceContext';
import { useToast } from '../contexts/ToastContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useLanguage } from '../i18n';
import { apiRequest } from '../lib/api';
import { mapPageMayLoad, yandexMapsLang, type LatLon } from '../lib/yandexMaps/shared';
import { useYandexMapsSetup } from '../lib/yandexMaps/useYandexMapsSetup';
import type { RootStackParamList } from '../navigation/types';
import { shortAddress } from '../utils/address';
import {
    ALL_CATEGORIES,
    branchCardActions,
    branchListEntries,
    branchMapCategories,
    buildBranchMapCommand,
    filterBranchesByCategory,
    formatDistance,
    markersCommand,
    NEARBY_RADIUS_KM,
    nearbyEndpoint,
    normalizeBranchMapRows,
    normalizeNearbyRows,
    parseBranchMapMessage,
    type BranchMapCommand,
    type BranchMapItem,
    type NearbyDistance,
} from './map/branchMapBridge';
import { buildBranchMapHtml } from './map/branchMapHtml';

type MapScreenNavigation = NativeStackNavigationProp<RootStackParamList, 'Map'>;

type PageStatus = 'loading' | 'ready' | 'error';

type ViewMode = 'map' | 'list';

/** «Рядом со мной»: where the phone is and which salons are around it. */
type NearbyState =
    | { status: 'idle' }
    | { status: 'busy' }
    | { status: 'denied' }
    | { status: 'failed' }
    | { status: 'error'; position: LatLon }
    | { status: 'done'; position: LatLon; items: NearbyDistance[] };

export const BRANCHES_MAP_QUERY_KEY = ['branches-map'] as const;

function FloatingIconButton({ icon, label, onPress, busy, testID }: {
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    onPress: () => void;
    busy?: boolean;
    testID?: string;
}) {
    return (
        <MotionPressable
            onPress={onPress}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ busy: !!busy }}
            style={styles.iconButton}
            testID={testID}
        >
            {busy ? <ActivityIndicator color={colors.text.primary} /> : <Ionicons name={icon} size={22} color={colors.text.primary} />}
        </MotionPressable>
    );
}

/**
 * The client map of salons (the website's /map without its page chrome): a full-screen Yandex
 * map with clustered markers or the same salons as a list, category chips for both, «Рядом со
 * мной» and a native card of the chosen salon.
 */
export default function MapScreen() {
    const navigation = useNavigation<MapScreenNavigation>();
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const insets = useContext(SafeAreaInsetsContext);
    const network = useNetworkStatus();
    const { apiKey, keyLoading, baseUrl } = useYandexMapsSetup();
    const webViewRef = useRef<React.ElementRef<typeof WebView>>(null);

    // «Для кого» (docs/AUDIENCE_SPLIT.md): the map, the list and «Рядом» show the chosen side.
    const { audience, ready: audienceReady } = useAudience();
    const branchesQuery = useQuery({
        queryKey: [...BRANCHES_MAP_QUERY_KEY, audience ?? 'all'],
        queryFn: async () => normalizeBranchMapRows(
            await apiRequest<unknown>(audience ? `/branches/map?audience=${audience}` : '/branches/map'),
        ),
        enabled: audienceReady,
        staleTime: 5 * 60 * 1000,
    });
    const branches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);

    const [view, setView] = useState<ViewMode>('map');
    const [status, setStatus] = useState<PageStatus>('loading');
    const [reloadKey, setReloadKey] = useState(0);
    const [categoryId, setCategoryId] = useState<string>(ALL_CATEGORIES);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [nearby, setNearby] = useState<NearbyState>({ status: 'idle' });
    const [cardHeight, setCardHeight] = useState(0);

    const categories = useMemo(() => branchMapCategories(branches, locale), [branches, locale]);
    // A category that disappeared after a refresh falls back to "Все".
    const activeCategory = categoryId === ALL_CATEGORIES || categories.some((c) => c.id === categoryId) ? categoryId : ALL_CATEGORIES;
    const visible = useMemo(() => filterBranchesByCategory(branches, activeCategory), [branches, activeCategory]);
    const entries = useMemo(
        () => branchListEntries(visible, nearby.status === 'done' ? nearby.items : null),
        [visible, nearby],
    );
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
    const nearbyRef = useRef(nearby);
    nearbyRef.current = nearby;
    useEffect(() => {
        if (status !== 'ready' || !branchesQuery.data) return;
        send(markersCommand(visible, true));
        const current = selectedRef.current;
        if (current && visible.some((branch) => branch.id === current)) send({ type: 'select', id: current });
        // A reloaded page gets the phone's dot back.
        const known = nearbyRef.current;
        if (known.status === 'done' || known.status === 'error') send({ type: 'showUser', lat: known.position.lat, lon: known.position.lon });
    }, [status, visible, branchesQuery.data, send]);

    // A salon hidden by the filter closes its card.
    useEffect(() => {
        if (selectedId && !selected) setSelectedId(null);
    }, [selectedId, selected]);

    const closeCard = useCallback(() => {
        setSelectedId(null);
        send({ type: 'select', id: null });
    }, [send]);

    // Android back closes the card first, then leaves the screen.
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

    /**
     * «Рядом со мной» and the map's locate button: the phone's position (never blocking), the dot
     * on the map, then the salons around it from GET /api/branches/nearby for the list order.
     * On the map a problem is a toast; the list explains it in place.
     */
    const findNearby = async (from: ViewMode) => {
        setNearby({ status: 'busy' });
        let position: LatLon;
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (permission.status !== 'granted') {
                setNearby({ status: 'denied' });
                if (from === 'map') showToast(t('booking.map.locationDenied'), 'info');
                return;
            }
            const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
            position = { lat: current.coords.latitude, lon: current.coords.longitude };
        } catch {
            setNearby({ status: 'failed' });
            if (from === 'map') showToast(t('booking.map.locationFailed'), 'warning');
            return;
        }
        send({ type: 'showUser', lat: position.lat, lon: position.lon });
        try {
            const items = normalizeNearbyRows(await apiRequest<unknown>(nearbyEndpoint(position.lat, position.lon, audience)));
            setNearby({ status: 'done', position, items });
        } catch {
            setNearby({ status: 'error', position });
            if (from === 'map') showToast(t('booking.map.nearbyError'), 'warning');
        }
    };

    /** From the list: back to the map with this salon in view and its card open. */
    const showOnMap = (branch: BranchMapItem) => {
        setView('map');
        setSelectedId(branch.id);
        send({ type: 'select', id: branch.id, focus: true });
    };

    const openFromList = (branch: BranchMapItem) => {
        setSelectedId(branch.id);
        send({ type: 'select', id: branch.id });
    };

    const changeView = (next: ViewMode) => {
        setView(next);
    };

    const toHome = () => navigation.navigate('Main', { screen: 'Home' });

    const bottomInset = insets?.bottom ?? 0;
    const busy = nearby.status === 'busy';

    // What stops both views: no network, no list, no salons.
    let dataBlocker: React.ReactNode = null;
    if (network.isOffline) {
        dataBlocker = (
            <ErrorState
                title={t('booking.map.offlineTitle')}
                message={t('booking.map.offlineMessage')}
                retryLabel={t('booking.retry')}
                onRetry={retryAll}
                testID="map-offline"
            />
        );
    } else if (branchesQuery.isError) {
        dataBlocker = (
            <ErrorState
                title={t('booking.map.listError')}
                message={t('booking.checkConnection')}
                retryLabel={t('booking.retry')}
                onRetry={retryAll}
                testID="map-list-error"
            />
        );
    } else if (branchesQuery.data && branches.length === 0 && audience) {
        dataBlocker = <AudienceEmptyState audience={audience} />;
    } else if (branchesQuery.data && branches.length === 0) {
        dataBlocker = (
            <EmptyState
                icon="map-outline"
                title={t('booking.map.emptyTitle')}
                message={t('booking.map.emptyMessage')}
                action={<Button title={t('booking.map.toList')} onPress={toHome} variant="outline" fullWidth testID="map-to-home" />}
            />
        );
    }

    // What stops only the map: no key, a page that failed. The list still works.
    let mapBlocker: React.ReactNode = null;
    if (!keyLoading && !apiKey) {
        mapBlocker = (
            <EmptyState
                icon="map-outline"
                title={t('booking.map.unavailableTitle')}
                message={t('booking.map.noKeyMessage')}
                action={<Button title={t('booking.map.showList')} onPress={() => changeView('list')} variant="outline" fullWidth testID="map-show-list" />}
            />
        );
    } else if (status === 'error') {
        mapBlocker = (
            <ErrorState
                title={t('booking.map.loadError')}
                message={t('booking.checkConnection')}
                retryLabel={t('booking.retry')}
                onRetry={reloadPage}
                testID="map-page-error"
            />
        );
    }

    if (dataBlocker) {
        return (
            <View style={styles.container} testID="map-screen">
                <View style={[styles.blocker, { paddingBottom: bottomInset }]}>{dataBlocker}</View>
            </View>
        );
    }

    const listLoading = branchesQuery.isLoading || !audienceReady;
    const mapLoading = !mapBlocker && (keyLoading || listLoading || status === 'loading');
    const mapReady = !mapBlocker && !mapLoading;
    const cardOpen = !!selected && (view === 'list' || mapReady);

    return (
        <View style={styles.container} testID="map-screen">
            <View style={styles.header}>
                <SegmentedTabs
                    tabs={[
                        { key: 'map', label: t('booking.map.view.map') },
                        { key: 'list', label: t('booking.map.view.list') },
                    ]}
                    value={view}
                    onChange={changeView}
                    testID="map-view"
                />
                <AudienceSwitch testID="map-audience" />
                {categories.length > 0 ? (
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
                ) : null}
            </View>

            <View style={styles.content}>
                {/* The map stays mounted under the list, so switching back is instant. */}
                {mapBlocker ? (
                    view === 'map' ? <View style={[styles.blocker, { paddingBottom: bottomInset }]}>{mapBlocker}</View> : null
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

                        {view === 'map' && mapLoading ? (
                            <View style={styles.loadingOverlay} pointerEvents="none">
                                <View style={styles.loadingPill} accessibilityRole="progressbar" accessibilityLabel={t('booking.map.loading')}>
                                    <ActivityIndicator color={colors.tone.accent.fg} />
                                    <Text style={styles.loadingText}>{t('booking.map.loading')}</Text>
                                </View>
                            </View>
                        ) : null}

                        {view === 'map' && mapReady ? (
                            <View
                                style={[styles.locate, { bottom: (cardOpen ? cardHeight : bottomInset) + space.lg }]}
                                pointerEvents="box-none"
                            >
                                <FloatingIconButton
                                    icon="locate"
                                    label={t('booking.map.locate')}
                                    onPress={() => void findNearby('map')}
                                    busy={busy}
                                    testID="map-locate"
                                />
                            </View>
                        ) : null}
                    </>
                )}

                {view === 'list' ? (
                    <BranchList
                        loading={listLoading}
                        entries={entries}
                        nearby={nearby}
                        busy={busy}
                        bottomPadding={(cardOpen ? cardHeight : bottomInset) + space.lg}
                        onFindNearby={() => void findNearby('list')}
                        onOpen={openFromList}
                    />
                ) : null}

                {cardOpen && selected ? (
                    <BranchCard
                        branch={selected}
                        bottomInset={bottomInset}
                        onLayout={setCardHeight}
                        onClose={closeCard}
                        onBook={(target) => navigation.navigate('Booking', target)}
                        onOpenBusiness={(target) => navigation.navigate('Business', target)}
                        onRoute={(url) => { void Linking.openURL(url); }}
                        onShowOnMap={view === 'list' && !mapBlocker ? () => showOnMap(selected) : undefined}
                    />
                ) : null}
            </View>
        </View>
    );
}

function nearbyNotice(nearby: NearbyState, t: ReturnType<typeof useLanguage>['t']): { variant: FeedbackBannerVariant; message: string; settings?: boolean } | null {
    switch (nearby.status) {
        case 'denied':
            return { variant: 'info', message: t('booking.map.nearbyDenied'), settings: true };
        case 'failed':
            return { variant: 'warning', message: t('booking.map.locationFailed') };
        case 'error':
            return { variant: 'warning', message: t('booking.map.nearbyError') };
        case 'done':
            return nearby.items.length === 0 ? { variant: 'info', message: t('booking.map.nearbyEmpty', { radius: NEARBY_RADIUS_KM }) } : null;
        default:
            return null;
    }
}

function BranchList({ loading, entries, nearby, busy, bottomPadding, onFindNearby, onOpen }: {
    loading: boolean;
    entries: ReturnType<typeof branchListEntries>;
    nearby: NearbyState;
    busy: boolean;
    bottomPadding: number;
    onFindNearby: () => void;
    onOpen: (branch: BranchMapItem) => void;
}) {
    const { t, locale } = useLanguage();
    const notice = nearbyNotice(nearby, t);
    const sorted = nearby.status === 'done' && nearby.items.length > 0;

    return (
        <ScrollView
            style={styles.list}
            contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
            testID="map-list"
        >
            <Button
                title={t('booking.map.nearby')}
                onPress={onFindNearby}
                variant="outline"
                loading={busy}
                fullWidth
                leadingIcon={<Ionicons name="locate" size={18} color={colors.text.primary} />}
                testID="map-nearby"
            />
            {notice ? (
                <View testID="map-nearby-notice">
                    <FeedbackBanner
                        variant={notice.variant}
                        message={notice.message}
                        compact
                        action={notice.settings ? (
                            <Button title={t('booking.map.openSettings')} onPress={() => { void Linking.openSettings(); }} variant="ghost" size="sm" testID="map-open-settings" />
                        ) : undefined}
                        style={styles.notice}
                    />
                </View>
            ) : null}
            {sorted ? <Text style={styles.listCaption}>{t('booking.map.nearbySorted')}</Text> : null}

            {loading ? (
                <SkeletonList rows={5} avatar={false} testID="map-list-skeleton" />
            ) : (
                <ListGroup testID="map-list-rows">
                    {entries.map(({ branch, distanceKm }) => {
                        const distance = distanceKm == null ? null : formatDistance(distanceKm, locale);
                        return (
                            <ListRow
                                key={branch.id}
                                icon="location-outline"
                                title={branch.businessName || branch.branchName}
                                subtitle={[branch.categoryName, branch.businessName ? branch.branchName : null, shortAddress(branch.address)].filter(Boolean).join(' · ')}
                                value={distance ? t(distance.key, { value: distance.value }) : undefined}
                                onPress={() => onOpen(branch)}
                                testID={`map-list-row-${branch.id}`}
                            />
                        );
                    })}
                </ListGroup>
            )}
        </ScrollView>
    );
}

function BranchCard({ branch, bottomInset, onLayout, onClose, onBook, onOpenBusiness, onRoute, onShowOnMap }: {
    branch: BranchMapItem;
    bottomInset: number;
    onLayout: (height: number) => void;
    onClose: () => void;
    onBook: (target: { slug: string; branch: string; previewName?: string }) => void;
    onOpenBusiness: (target: { slug: string; previewName?: string }) => void;
    onRoute: (url: string) => void;
    /** In the list: back to the map with this salon in view. */
    onShowOnMap?: () => void;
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
            {/* The salon cover as a wide strip (cropped around the centre) so the sheet leaves the map in view; none without a cover. */}
            <SalonCover uri={branch.businessCoverUrl} radius={radii.md} style={styles.cardCover} testID="map-card-cover" />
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

            {onShowOnMap ? (
                <Button
                    title={t('booking.map.showOnMap')}
                    onPress={onShowOnMap}
                    variant="ghost"
                    fullWidth
                    leadingIcon={<Ionicons name="map-outline" size={18} color={colors.text.primary} />}
                    testID="map-card-show-on-map"
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface.page },
    header: {
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        paddingBottom: space.sm,
        gap: space.sm,
        backgroundColor: colors.surface.page,
    },
    content: { flex: 1 },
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
    list: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.surface.page },
    listContent: { paddingHorizontal: layout.gutter, paddingTop: space.sm, gap: layout.itemGap },
    listCaption: { ...typeScale.caption, color: colors.text.tertiary },
    notice: { marginBottom: 0 },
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
    cardCover: { aspectRatio: 2.4 },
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
