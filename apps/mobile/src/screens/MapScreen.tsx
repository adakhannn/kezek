import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { publicReviewRating } from '@shared-client/reviewRating';

import { AudienceEmptyState, AudienceSwitch } from '../components/AudienceControls';
import SegmentedTabs from '../components/SegmentedTabs';
import Button from '../components/ui/Button';
import ChipGroup from '../components/ui/ChipGroup';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import FeedbackBanner, { type FeedbackBannerVariant } from '../components/ui/FeedbackBanner';
import MotionPressable from '../components/ui/MotionPressable';
import { reviewRatingA11yLabel } from '../components/ui/RatingBadge';
import SalonCover from '../components/ui/SalonCover';
import SalonThumb from '../components/ui/SalonThumb';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { layout, radii, space, typeScale } from '../constants/theme';
import { useAudience } from '../contexts/AudienceContext';
import { useToast } from '../contexts/ToastContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useLanguage, type Translate } from '../i18n';
import { apiRequest } from '../lib/api';
import { readPositionFix } from '../lib/positionFix';
import { mapPageMayLoad, YANDEX_MARKS_HEIGHT, yandexMapsLang, type LatLon } from '../lib/yandexMaps/shared';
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
import { BranchFavoriteButton } from './favorites/FavoriteHeart';
import { buildBranchMapHtml } from './map/branchMapHtml';
import { freeTodayIds, UNKNOWN_AVAILABILITY, useMapAvailability, type BranchAvailability } from './map/mapAvailability';
import { NearestTime, nearestWhenText } from './home/nearestTime';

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

/** Among salons a few streets do not matter: where the phone was within five minutes answers at once, as on the website. */
const KNOWN_POSITION_MS = 300_000;
const KNOWN_POSITION_METRES = 1000;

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
    // Free time today per branch (package S3): the card's and rows' nearest block, the pins' violet core.
    const availability = useMapAvailability(branches, audience, audienceReady && !!branchesQuery.data);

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
        background: colors.surface.canvas,
        // Direction C §5.8: ink pins on a canvas ring; the chosen one is larger, a violet core = free today.
        accent: colors.accent.fill,
        selectedAccent: colors.accent.fill,
        ring: colors.surface.canvas,
        free: colors.availability.free,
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
    const freeIds = useMemo(() => freeTodayIds(visible, availability), [visible, availability]);
    // The map zooms to the markers when the set changes (filter, reload), not when only the dots arrive.
    const fittedFor = useRef<BranchMapItem[] | null>(null);
    useEffect(() => {
        if (status !== 'ready' || !branchesQuery.data) {
            fittedFor.current = null;
            return;
        }
        const fit = fittedFor.current !== visible;
        fittedFor.current = visible;
        send(markersCommand(visible, fit, freeIds));
        // Only the dots changed: the page keeps the chosen marker and the phone's dot.
        if (!fit) return;
        const current = selectedRef.current;
        if (current && visible.some((branch) => branch.id === current)) send({ type: 'select', id: current });
        // A reloaded page gets the phone's dot back.
        const known = nearbyRef.current;
        if (known.status === 'done' || known.status === 'error') send({ type: 'showUser', lat: known.position.lat, lon: known.position.lon });
    }, [status, visible, branchesQuery.data, send, freeIds]);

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
     * On the map a problem is a toast (not over another screen the person has gone to); the list explains it in place.
     */
    const findNearby = async (from: ViewMode) => {
        setNearby({ status: 'busy' });
        const say = (text: string, tone: 'info' | 'warning') => {
            if (from === 'map' && navigation.isFocused()) showToast(text, tone);
        };
        let position: LatLon;
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (permission.status !== 'granted') {
                setNearby({ status: 'denied' });
                say(t('booking.map.locationDenied'), 'info');
                return;
            }
            const known = await Location.getLastKnownPositionAsync({ maxAge: KNOWN_POSITION_MS, requiredAccuracy: KNOWN_POSITION_METRES });
            const coords = known?.coords ?? await readPositionFix(Location.Accuracy.Balanced);
            if (!coords) throw new Error('No position in time');
            position = { lat: coords.latitude, lon: coords.longitude };
        } catch {
            setNearby({ status: 'failed' });
            say(t('booking.map.locationFailed'), 'warning');
            return;
        }
        send({ type: 'showUser', lat: position.lat, lon: position.lon });
        try {
            const items = normalizeNearbyRows(await apiRequest<unknown>(nearbyEndpoint(position.lat, position.lon, audience)));
            setNearby({ status: 'done', position, items });
        } catch {
            setNearby({ status: 'error', position });
            say(t('booking.map.nearbyError'), 'warning');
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

    const toHome = () => navigation.popTo('Main', { screen: 'Home' });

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
    } else if (branchesQuery.data && branches.length === 0 && !audience) {
        dataBlocker = (
            <EmptyState
                icon="map-outline"
                title={t('booking.map.emptyTitle')}
                message={t('booking.map.emptyMessage')}
                action={<Button title={t('booking.map.toList')} onPress={toHome} variant="outline" fullWidth testID="map-to-home" />}
            />
        );
    }

    // Nothing for the chosen side: said over the map and the list, so the side can be changed back in the header.
    const emptySide = branchesQuery.data && branches.length === 0 ? audience : null;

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
    // The map ends where the card (or the phone's own buttons) begins: the marks of Yandex along its edge stay in sight.
    const covered = cardOpen ? cardHeight : bottomInset;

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
                                containerStyle={{ marginBottom: covered }}
                                style={styles.webView}
                                testID="mobile-map-webview"
                            />
                        ) : null}

                        {view === 'map' && mapLoading ? (
                            <View style={styles.loadingOverlay} pointerEvents="none">
                                <View style={styles.loadingPill} accessibilityRole="progressbar" accessibilityLabel={t('booking.map.loading')}>
                                    <ActivityIndicator color={colors.text.primary} />
                                    <Text style={styles.loadingText}>{t('booking.map.loading')}</Text>
                                </View>
                            </View>
                        ) : null}

                        {view === 'map' && mapReady && !emptySide ? (
                            <View
                                style={[styles.locate, { bottom: covered + YANDEX_MARKS_HEIGHT + space.sm }]}
                                pointerEvents="box-none"
                                testID="map-locate-place"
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

                {emptySide ? (
                    <View style={[styles.list, styles.blocker, { paddingBottom: bottomInset }]} testID="map-empty-side">
                        <AudienceEmptyState audience={emptySide} />
                    </View>
                ) : null}

                {view === 'list' && !emptySide ? (
                    <BranchList
                        loading={listLoading}
                        entries={entries}
                        nearby={nearby}
                        busy={busy}
                        bottomPadding={covered + space.lg}
                        availability={availability}
                        onFindNearby={() => void findNearby('list')}
                        onOpen={openFromList}
                    />
                ) : null}

                {cardOpen && selected ? (
                    <BranchCard
                        branch={selected}
                        availability={availability.get(selected.id) ?? UNKNOWN_AVAILABILITY}
                        bottomInset={bottomInset}
                        onLayout={setCardHeight}
                        onClose={closeCard}
                        onBook={(target) => navigation.navigate('Business', target)}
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

function BranchList({ loading, entries, nearby, busy, bottomPadding, availability, onFindNearby, onOpen }: {
    loading: boolean;
    entries: ReturnType<typeof branchListEntries>;
    nearby: NearbyState;
    busy: boolean;
    bottomPadding: number;
    availability: ReadonlyMap<string, BranchAvailability>;
    onFindNearby: () => void;
    onOpen: (branch: BranchMapItem) => void;
}) {
    const { t } = useLanguage();
    const notice = nearbyNotice(nearby, t);
    const sorted = nearby.status === 'done' && nearby.items.length > 0;

    return (
        <ScrollView
            keyboardShouldPersistTaps="handled"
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
                <View style={styles.rows} testID="map-list-skeleton">
                    {Array.from({ length: 5 }, (_, index) => <MapRowSkeleton key={index} />)}
                </View>
            ) : (
                <View style={styles.rows} testID="map-list-rows">
                    {entries.map(({ branch, distanceKm }) => (
                        <MapSalonRow
                            key={branch.id}
                            branch={branch}
                            distanceKm={distanceKm}
                            availability={availability.get(branch.id) ?? UNKNOWN_AVAILABILITY}
                            onPress={() => onOpen(branch)}
                        />
                    ))}
                </View>
            )}
        </ScrollView>
    );
}

/** «Центр · ул. Ленина 1 · 350 м»: the branch (when the salon has a name), short address, distance. */
function branchMetaParts(branch: BranchMapItem, distanceText: string | null): string[] {
    return [branch.businessName ? branch.branchName : null, shortAddress(branch.address), distanceText]
        .filter((part): part is string => Boolean(part));
}

/** The salon's public rating from the map fields (W6): «★ 4.8» from three reviews, else «Новый салон». */
function branchRating(branch: BranchMapItem) {
    return publicReviewRating({ review_avg: branch.reviewAvg ?? null, review_count: branch.reviewCount ?? 0 });
}

/** «★ 4.8» (ink, tabular) or «Новый салон» at the start of a meta line, as on home rows. */
function RatingPart({ branch }: { branch: BranchMapItem }) {
    const { t } = useLanguage();
    const rating = branchRating(branch);
    return rating.kind === 'rated'
        ? <Text style={styles.rating}>{`★ ${rating.label}`}</Text>
        : <Text>{t('discovery.home.newSalon')}</Text>;
}

/**
 * The one accessible label of a map row or card: name, branch, rating, the full address, distance,
 * «Акция», the nearest time (direction §3.3: the nearest block is hidden, its content is here).
 */
export function mapBranchA11yLabel(branch: BranchMapItem, availability: BranchAvailability, distanceText: string | null, t: Translate): string {
    const parts = [
        branch.businessName || branch.branchName,
        branch.businessName ? branch.branchName : null,
        reviewRatingA11yLabel(t, { review_avg: branch.reviewAvg ?? null, review_count: branch.reviewCount ?? 0 }),
        branch.address,
        distanceText,
    ].filter((part): part is string => Boolean(part));
    if (availability.hasPromotion) parts.push(t('home.row.promo'));
    const when = nearestWhenText(availability.nearest, t);
    if (when) parts.push(t('home.row.nearestA11y', { when }));
    if (availability.nearest.kind === 'none') parts.push(t('home.row.noTime'));
    return parts.join(', ');
}

/**
 * A salon in the map's list (direction C §5.8): 48 thumb, the name, the
 * branch · short address · distance, «Акция», the branch's nearest free time on the right. The whole
 * row is one button; it opens the card with «Записаться», «Маршрут» and «Показать на карте».
 */
function MapSalonRow({ branch, distanceKm, availability, onPress }: {
    branch: BranchMapItem;
    distanceKm: number | null;
    availability: BranchAvailability;
    onPress: () => void;
}) {
    const { t, locale } = useLanguage();
    const distance = distanceKm == null ? null : formatDistance(distanceKm, locale);
    const distanceText = distance ? t(distance.key, { value: distance.value }) : null;
    const id = `map-list-row-${branch.id}`;
    const meta = branchMetaParts(branch, distanceText).join(' · ');
    return (
        <MotionPressable
            scale="subtle"
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={mapBranchA11yLabel(branch, availability, distanceText, t)}
            style={styles.row}
            testID={id}
        >
            <SalonThumb
                size={48}
                name={branch.businessName || branch.branchName}
                coverUrl={branch.businessCoverUrl}
                logoUrl={branch.businessLogoUrl}
                testID={`${id}-thumb`}
            />
            <View style={styles.rowMain}>
                <Text style={styles.rowName} numberOfLines={2}>{branch.businessName || branch.branchName}</Text>
                <Text style={styles.rowMeta}>
                    <RatingPart branch={branch} />
                    {meta ? ` · ${meta}` : null}
                    {availability.hasPromotion ? (
                        <>
                            {' · '}
                            <Text style={styles.promo} testID={`${id}-promo`}>{t('home.row.promo')}</Text>
                        </>
                    ) : null}
                </Text>
            </View>
            <NearestTime nearest={availability.nearest} testID={`${id}-nearest`} />
        </MotionPressable>
    );
}

function MapRowSkeleton() {
    return (
        <View style={styles.row}>
            <SkeletonBlock width={48} height={48} radius={radii.chip} />
            <View style={styles.rowMain}>
                <SkeletonBlock width="70%" height={16} />
                <SkeletonBlock width="50%" height={12} />
            </View>
            <SkeletonBlock width={48} height={32} />
        </View>
    );
}

/**
 * The card of a chosen branch (direction C §5.8): the 2.4 : 1 cover when there is one, the 48 thumb
 * with the name and «Акция», the address with the branch's nearest free time (package S, today) on
 * the right, then outline «Записаться» (the salon page on this branch) and ghost «Маршрут». The photo
 * and the name open the same page: people tap them first.
 */
function BranchCard({ branch, availability, bottomInset, onLayout, onClose, onBook, onRoute, onShowOnMap }: {
    branch: BranchMapItem;
    availability: BranchAvailability;
    bottomInset: number;
    onLayout: (height: number) => void;
    onClose: () => void;
    onBook: (target: { slug: string; branch: string; previewName?: string }) => void;
    onRoute: (url: string) => void;
    /** In the list: back to the map with this salon in view. */
    onShowOnMap?: () => void;
}) {
    const { t } = useLanguage();
    const actions = branchCardActions(branch);
    const name = branch.businessName || branch.branchName;
    const openSalon = actions.booking ? () => { if (actions.booking) onBook(actions.booking); } : undefined;
    // The salon cover as a wide strip (cropped around the centre) so the sheet leaves the map in view; none without a cover.
    const cover = <SalonCover uri={branch.businessCoverUrl} radius={radii.card} style={styles.cardCover} testID="map-card-cover" />;
    const routeButton = actions.directionsUrl ? (
        <View style={styles.cardButton}>
            <Button
                title={t('booking.map.route')}
                onPress={() => { if (actions.directionsUrl) onRoute(actions.directionsUrl); }}
                variant="ghost"
                fullWidth
                leadingIcon={<Ionicons name="navigate-outline" size={20} color={colors.text.primary} />}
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
            {openSalon && branch.businessCoverUrl ? (
                // The name below says the same to a screen reader.
                <Pressable onPress={openSalon} accessible={false} importantForAccessibility="no-hide-descendants" testID="map-card-open-cover">{cover}</Pressable>
            ) : cover}
            <View style={styles.cardHeader}>
                <Pressable
                    onPress={openSalon}
                    style={({ pressed }) => [styles.cardOpen, pressed && openSalon ? styles.pressed : null]}
                    accessible
                    accessibilityRole={openSalon ? 'button' : 'header'}
                    accessibilityLabel={mapBranchA11yLabel(branch, availability, null, t)}
                    testID="map-card-open"
                >
                    <SalonThumb size={48} name={name} coverUrl={branch.businessCoverUrl} logoUrl={branch.businessLogoUrl} testID="map-card-thumb" />
                    <View style={styles.cardTitle}>
                        <Text style={styles.businessName} numberOfLines={2}>{name}</Text>
                        {/* «★ 4.8 · Центр · Акция», as the website's card (W6). */}
                        <Text style={styles.branchName} numberOfLines={1} testID="map-card-meta">
                            <RatingPart branch={branch} />
                            {branch.branchName && branch.businessName ? ` · ${branch.branchName}` : null}
                            {availability.hasPromotion ? (
                                <>
                                    {' · '}
                                    <Text style={styles.cardPromo} testID="map-card-promo">{t('home.row.promo')}</Text>
                                </>
                            ) : null}
                        </Text>
                    </View>
                </Pressable>
                {/* The heart of this branch (favorites CONTRACT §5A); hidden while the feature is off. */}
                <BranchFavoriteButton branchId={branch.id} name={name} testID="map-card-favorite" />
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

            {branch.address || availability.nearest.kind !== 'unknown' ? (
                <View style={styles.addressRow}>
                    <View style={styles.addressText} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                        {branch.address ? (
                            <>
                                <Ionicons name="location-outline" size={18} color={colors.text.secondary} />
                                <Text style={styles.address} numberOfLines={1}>{shortAddress(branch.address) ?? branch.address}</Text>
                            </>
                        ) : null}
                    </View>
                    <NearestTime nearest={availability.nearest} testID="map-card-nearest" />
                </View>
            ) : null}

            {actions.booking ? (
                <View style={styles.cardRow}>
                    <View style={styles.cardButton}>
                        <Button
                            title={t('booking.map.book')}
                            onPress={() => { if (actions.booking) onBook(actions.booking); }}
                            variant="outline"
                            fullWidth
                            testID="map-card-book"
                        />
                    </View>
                    {routeButton}
                </View>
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
                    leadingIcon={<Ionicons name="map-outline" size={20} color={colors.text.primary} />}
                    testID="map-card-show-on-map"
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface.canvas },
    header: {
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        paddingBottom: space.sm,
        gap: space.sm,
        backgroundColor: colors.surface.canvas,
    },
    content: { flex: 1 },
    webView: { flex: 1, backgroundColor: colors.surface.canvas },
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
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    loadingText: { ...typeScale.callout, color: colors.text.primary },
    locate: { position: 'absolute', right: layout.gutter },
    // Over the map: a surface disc with a hairline-strong ring (no shadow, direction C §2.4).
    iconButton: {
        width: MIN_TOUCH_TARGET + space.xs,
        height: MIN_TOUCH_TARGET + space.xs,
        borderRadius: radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.card,
        borderWidth: 1,
        borderColor: colors.border.light,
    },
    list: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.surface.canvas },
    listContent: { paddingHorizontal: layout.gutter, paddingTop: space.sm, gap: space.sm },
    listCaption: { ...typeScale.caption, color: colors.text.tertiary },
    notice: { marginBottom: 0 },
    rows: { gap: space.sm },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: space.md,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    rowMain: { flex: 1, minWidth: 0, gap: space.xxs },
    rowName: { ...typeScale.bodyStrong, color: colors.text.primary },
    rowMeta: { ...typeScale.caption, color: colors.text.secondary },
    promo: { color: colors.tone.promo.fg, fontWeight: '600' },
    rating: { color: colors.text.primary, fontVariant: ['tabular-nums'] },
    // A sheet over the map: surface, 16 top radius, a hairline top line instead of a shadow.
    card: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: space.lg,
        paddingHorizontal: layout.gutter,
        gap: space.md,
        borderTopLeftRadius: radii.sheet,
        borderTopRightRadius: radii.sheet,
        borderTopWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    cardCover: { aspectRatio: 2.4 },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    cardOpen: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.md },
    pressed: { opacity: colors.interactive.pressedOpacity },
    cardTitle: { flex: 1, minWidth: 0, gap: space.xxs },
    businessName: { ...typeScale.bodyStrong, color: colors.text.primary },
    branchName: { ...typeScale.caption, color: colors.text.secondary },
    cardPromo: { fontWeight: '600', color: colors.tone.promo.fg },
    closeButton: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center', marginRight: -space.sm },
    addressRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    addressText: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.xs },
    address: { ...typeScale.caption, color: colors.text.secondary, flex: 1 },
    noBooking: { ...typeScale.caption, color: colors.text.tertiary },
    cardRow: { flexDirection: 'row', gap: space.sm },
    cardButton: { flex: 1 },
});
