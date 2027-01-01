import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { PLACE_ZOOM } from '@shared-client/mapPlaces';

import Button from '../../../../components/ui/Button';
import ErrorState from '../../../../components/ui/ErrorState';
import Input from '../../../../components/ui/Input';
import MotionPressable from '../../../../components/ui/MotionPressable';
import { MIN_TOUCH_TARGET } from '../../../../constants/accessibility';
import { colors } from '../../../../constants/colors';
import { elevation, layout, radii, space, typeScale } from '../../../../constants/theme';
import { useNetworkStatus } from '../../../../hooks/useNetworkStatus';
import { useLanguage } from '../../../../i18n';
import { mapCommandScript, mapPageMayLoad, type MapView } from '../../../../lib/maps/mapPage';
import { useMapSetup } from '../../../../lib/maps/useMapSetup';
import { mapPickerStart, parseMapPickerMessage, type LatLon, type MapPickerCommand } from './mapPickerBridge';
import { buildMapPickerHtml } from './mapPickerHtml';
import { usePlacePicker, type MapPick } from './usePlacePicker';

type Props = {
    visible: boolean;
    /** What the form knows: the map opens on the marked entrance and looks for a typed address by itself. */
    opensWith: Parameters<typeof usePlacePicker>[0]['opensWith'];
    onClose: () => void;
    onConfirm: (pick: MapPick) => void;
};

/** How long the picker waits for the phone's last known position before it opens on the town. */
const LAST_POSITION_WAIT_MS = 1500;

async function lastKnownPosition(): Promise<LatLon | null> {
    try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.status !== 'granted') return null;
        const position = await Promise.race([
            Location.getLastKnownPositionAsync(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), LAST_POSITION_WAIT_MS)),
        ]);
        return position ? { lat: position.coords.latitude, lon: position.coords.longitude } : null;
    } catch {
        return null;
    }
}

/**
 * «Выбрать на карте»: where the entrance of a branch is, on a full-screen map (the website's picker, docs/MAP.md). The field above the map is the address of
 * the branch: the map looks for it, and it goes back to the form with the mark.
 */
export default function BranchMapPicker({ visible, ...props }: Props) {
    return (
        <Modal
            visible={visible}
            animationType="slide"
            presentationStyle="fullScreen"
            statusBarTranslucent
            onRequestClose={props.onClose}
        >
            {visible ? <MapPickerBody {...props} /> : null}
        </Modal>
    );
}

function IconButton({ icon, label, onPress, busy, testID }: {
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

function MapPickerBody({ opensWith, onClose, onConfirm }: Omit<Props, 'visible'>) {
    const { t, locale } = useLanguage();
    const insets = useContext(SafeAreaInsetsContext);
    const network = useNetworkStatus();
    const webViewRef = useRef<React.ElementRef<typeof WebView>>(null);
    const { sources, baseUrl } = useMapSetup();
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [page, setPage] = useState<{ start: MapView; mark: LatLon | null } | null>(() => (
        opensWith.point ? { start: mapPickerStart(opensWith.point, null), mark: opensWith.point } : null
    ));
    const [reloadKey, setReloadKey] = useState(0);
    const send = (command: MapPickerCommand) => webViewRef.current?.injectJavaScript?.(mapCommandScript(command));
    const picker = usePlacePicker({ opensWith, send });
    const { address, point, busy, naming, note, choices } = picker;

    useEffect(() => {
        if (page) return;
        let alive = true;
        void lastKnownPosition().then((phone) => {
            if (alive) setPage({ start: mapPickerStart(null, phone), mark: null });
        });
        return () => { alive = false; };
    }, [page]);

    const title = t('catalog.app.mapPicker.title');
    const html = useMemo(() => (
        sources && page ? buildMapPickerHtml({ locale, title, markLabel: title, sources, baseUrl, ...page }) : null
    ), [sources, page, baseUrl, locale, title]);

    const handleMessage = (event: WebViewMessageEvent) => {
        const message = parseMapPickerMessage(event.nativeEvent.data);
        if (!message) return;
        if (message.type === 'error') return setStatus('error');
        if (message.type === 'ready') {
            setStatus('ready');
            // An answer that came while the page was still loading has moved the mark without it.
            if (point && point !== page?.mark) send({ type: 'mark', ...point, zoom: PLACE_ZOOM.exact });
        }
        picker.listen(message);
    };
    const confirm = () => {
        const pick = picker.take();
        if (pick) onConfirm(pick);
    };

    /** A new page opens where the old one was left: on the mark, when there is one. */
    const reload = () => {
        setStatus('loading');
        if (point) setPage({ start: mapPickerStart(point, null), mark: point });
        setReloadKey((key) => key + 1);
    };
    // There is no page without the network, so the one that comes back is a new one too.
    const [wasOffline, setWasOffline] = useState(network.isOffline);
    if (wasOffline !== network.isOffline) {
        setWasOffline(network.isOffline);
        if (wasOffline) reload();
    }

    const top = (insets?.top ?? 0) + space.sm;
    const bottom = (insets?.bottom ?? 0) + space.md;
    const blocker = network.isOffline ? (
        <ErrorState
            title={t('catalog.app.mapPicker.offlineTitle')}
            message={t('catalog.app.mapPicker.offlineMessage')}
            retryLabel={t('catalog.app.mapPicker.retry')}
            onRetry={reload}
            testID="map-picker-offline"
        />
    ) : status === 'error' ? (
        <ErrorState
            title={t('catalog.app.mapPicker.errorTitle')}
            message={t('catalog.app.mapPicker.errorMessage')}
            retryLabel={t('catalog.app.mapPicker.retry')}
            onRetry={reload}
            testID="map-picker-error"
        />
    ) : null;
    const ready = !blocker && status === 'ready';

    return (
        <View style={styles.container} testID="branch-map-picker">
            <View style={styles.mapArea}>
                {blocker ? (
                    <View style={[styles.blocker, { paddingTop: top + MIN_TOUCH_TARGET + space.lg }]}>{blocker}</View>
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
                                testID="branch-map-picker-webview"
                            />
                        ) : null}
                        {status === 'loading' ? (
                            <View style={styles.loadingOverlay} pointerEvents="none">
                                <View style={styles.loadingPill} accessibilityRole="progressbar" accessibilityLabel={t('catalog.app.mapPicker.loading')}>
                                    <ActivityIndicator color={colors.text.primary} />
                                    <Text style={styles.loadingText}>{t('catalog.app.mapPicker.loading')}</Text>
                                </View>
                            </View>
                        ) : null}
                    </>
                )}

                {/* Floating top bar: close, the address of the branch, where the phone is. */}
                <View style={[styles.topBar, { paddingTop: top }]} pointerEvents="box-none">
                    <View style={styles.topRow}>
                        <IconButton icon="close" label={t('catalog.app.mapPicker.close')} onPress={onClose} testID="map-picker-close" />
                        {ready ? (
                            <Input
                                value={address}
                                onChangeText={picker.type}
                                onSubmitEditing={() => void picker.find()}
                                placeholder={t('catalog.app.mapPicker.searchPlaceholder')}
                                accessibilityLabel={t('catalog.app.mapPicker.addressLabel')}
                                returnKeyType="search"
                                autoCorrect={false}
                                containerStyle={styles.searchContainer}
                                inputContainerStyle={styles.searchField}
                                leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />}
                                trailingIcon={address ? (
                                    <MotionPressable
                                        onPress={() => picker.type('')}
                                        accessibilityRole="button"
                                        accessibilityLabel={t('catalog.app.mapPicker.searchClear')}
                                        hitSlop={space.md}
                                        style={styles.clear}
                                    >
                                        <Ionicons name="close-circle" size={18} color={colors.text.tertiary} />
                                    </MotionPressable>
                                ) : undefined}
                                testID="map-picker-search"
                            />
                        ) : <View style={styles.searchContainer} />}
                        {ready ? (
                            <IconButton
                                icon="locate"
                                label={t('catalog.app.mapPicker.locate')}
                                onPress={() => void picker.here()}
                                busy={busy === 'here'}
                                testID="map-picker-locate"
                            />
                        ) : null}
                    </View>

                    {ready && busy === 'search' ? (
                        <View style={[styles.results, styles.resultsState]}>
                            <ActivityIndicator color={colors.text.primary} />
                            <Text style={styles.resultsStateText}>{t('catalog.app.mapPicker.searching')}</Text>
                        </View>
                    ) : null}
                    {ready && choices.length > 0 ? (
                        <View style={styles.results} testID="map-picker-results">
                            <Text style={styles.resultsTitle}>{t('catalog.app.mapPicker.choose')}</Text>
                            <ScrollView keyboardShouldPersistTaps="handled" style={styles.resultsList}>
                                {choices.map((place, index) => (
                                    <MotionPressable
                                        key={`${place.lat} ${place.lon}`}
                                        onPress={() => picker.choose(place)}
                                        accessibilityRole="button"
                                        accessibilityLabel={[place.name, place.address].filter(Boolean).join(', ')}
                                        style={[styles.resultRow, styles.resultSeparator]}
                                        testID={`map-picker-result-${index}`}
                                    >
                                        <Ionicons name="location-outline" size={20} color={colors.text.secondary} />
                                        <View style={styles.resultText}>
                                            {place.name ? <Text style={styles.resultTitle} numberOfLines={1}>{place.name}</Text> : null}
                                            <Text style={place.name ? styles.resultSubtitle : styles.resultTitle} numberOfLines={2}>{place.address}</Text>
                                        </View>
                                    </MotionPressable>
                                ))}
                            </ScrollView>
                        </View>
                    ) : null}
                </View>
            </View>

            {/* What goes back to the form, what to do next and the one primary action. */}
            {!blocker ? (
                <View style={[styles.sheet, { paddingBottom: bottom }]} testID="map-picker-sheet">
                    <View style={styles.place}>
                        {naming ? (
                            <View style={styles.naming}>
                                <ActivityIndicator size="small" color={colors.text.secondary} />
                                <Text style={styles.placeMuted}>{t('catalog.app.mapPicker.resolving')}</Text>
                            </View>
                        ) : address.trim() ? (
                            <Text style={styles.placeAddress} numberOfLines={3} testID="map-picker-address">{address.trim()}</Text>
                        ) : point ? (
                            <Text style={styles.placeMuted}>{t('catalog.app.mapPicker.noAddress')}</Text>
                        ) : null}
                        <Text style={styles.placeNote} accessibilityLiveRegion="polite" testID="map-picker-note">
                            {note ?? t(point ? 'catalog.app.mapPicker.marked' : 'catalog.app.mapPicker.hint')}
                        </Text>
                    </View>
                    <Button
                        title={t('catalog.app.mapPicker.confirm')}
                        onPress={confirm}
                        disabled={!point || naming || busy === 'search'}
                        size="lg"
                        fullWidth
                        testID="map-picker-confirm"
                    />
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface.page },
    mapArea: { flex: 1 },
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
    topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: layout.gutter },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    iconButton: {
        width: MIN_TOUCH_TARGET + space.xs,
        height: MIN_TOUCH_TARGET + space.xs,
        borderRadius: radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.card,
        ...elevation.floating,
    },
    searchContainer: { flex: 1, marginBottom: 0 },
    searchField: {
        minHeight: MIN_TOUCH_TARGET + space.xs,
        borderRadius: radii.pill,
        backgroundColor: colors.surface.card,
        ...elevation.floating,
    },
    clear: { minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    results: {
        marginTop: space.sm,
        borderRadius: radii.lg,
        backgroundColor: colors.surface.card,
        overflow: 'hidden',
        ...elevation.floating,
    },
    resultsTitle: { ...typeScale.callout, color: colors.text.secondary, paddingHorizontal: space.lg, paddingVertical: space.md },
    resultsList: { maxHeight: 320 },
    resultsState: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
    resultsStateText: { ...typeScale.callout, color: colors.text.secondary, flex: 1 },
    resultRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: MIN_TOUCH_TARGET + space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
    },
    resultSeparator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.subtle },
    resultText: { flex: 1 },
    resultTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    resultSubtitle: { ...typeScale.caption, color: colors.text.secondary },
    sheet: {
        paddingTop: space.lg,
        paddingHorizontal: layout.gutter,
        gap: space.md,
        backgroundColor: colors.surface.card,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    place: { gap: space.xxs },
    naming: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    placeAddress: { ...typeScale.bodyStrong, color: colors.text.primary },
    placeMuted: { ...typeScale.body, color: colors.text.secondary },
    placeNote: { ...typeScale.callout, color: colors.text.secondary },
});
