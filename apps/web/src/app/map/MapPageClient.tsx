'use client';

import type { ClientAudience } from '@shared-client/audience';
import { categoryName } from '@shared-client/categoryNames';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
    MapBranchCard,
    MapBranchRow,
    MapBranchRowSkeleton,
    branchPinHtml,
    branchPinLabel,
    type MapBranch,
} from './MapBranchParts';
import { useMapAvailability } from './mapAvailability';

import { AudienceEmptyState, AudienceSwitch, useAudienceChoice } from '@/app/_components/AudienceControls';
import { FavoritesRoot } from '@/app/_components/favorites/FavoritesRoot';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { escapeHtml } from '@/lib/htmlEscape';
import { logError } from '@/lib/log';
import { loadYandexMaps } from '@/lib/yamaps';

type BranchItem = MapBranch;

type YandexApi = {
    Placemark: new (c: [number, number], p: object, o?: object) => unknown;
    templateLayoutFactory?: { createClass: (template: string) => unknown };
};

type YMap = {
    geoObjects: { add: (o: unknown) => void; removeAll: () => void };
    setCenter: (coords: [number, number], zoom?: number, opts?: { duration?: number; useMapMargin?: boolean }) => void;
    container?: { fitToViewport: () => void };
    margin?: { setDefaultMargin: (margin: [number, number, number, number]) => void };
    destroy: () => void;
};

const DEFAULT_CENTER: [number, number] = [40.5146, 72.803]; // Osh
const DEFAULT_ZOOM = 12;
const NEARBY_ZOOM = 14;
/**
 * The strip along the bottom edge with «В Карты», «Условия» and the logo of Yandex, and the gap above it (`bottom-10`).
 * Their licence forbids covering it and lets them block the key (docs/OPERATIONS.md, «Нормы внешних сервисов»).
 */
const YANDEX_MARKS_HEIGHT = 40;

type Props = {
    yandexMapsApiKey?: string | null;
    /** «Для кого» (docs/AUDIENCE_SPLIT.md): the side from the cookie or the profile; null = all. */
    initialAudience?: ClientAudience | null;
    signedIn?: boolean;
};

export default function MapPageClient({ yandexMapsApiKey, initialAudience = null, signedIn = false }: Props) {
    const { t, locale } = useLanguage();
    const { audience, choose: chooseAudience, saving: audienceSaving } = useAudienceChoice({ initial: initialAudience, signedIn });
    const mapRef = useRef<HTMLDivElement>(null);
    const ymapsMapRef = useRef<YMap | null>(null);
    const placemarksRef = useRef<unknown[]>([]);
    const listContainerRef = useRef<HTMLDivElement>(null);
    const cardRef = useRef<HTMLElement>(null);
    /** How near a press in the list wants the map; a press on a pin leaves it as it is. */
    const wantedZoomRef = useRef<number | undefined>(undefined);

    const [branches, setBranches] = useState<BranchItem[]>([]);
    const [nearbyList, setNearbyList] = useState<BranchItem[] | null>(null);
    const [userPosition, setUserPosition] = useState<{ lat: number; lon: number } | null>(null);
    const [categoryId, setCategoryId] = useState<string>('');
    const [categories, setCategories] = useState<{ id: string; name: string | null }[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [mapLoadFailed, setMapLoadFailed] = useState(false);
    const [mapReady, setMapReady] = useState(false);
    const [mapError, setMapError] = useState<string | null>(null);
    const [geoError, setGeoError] = useState<string | null>(null);
    const [geoErrorDenied, setGeoErrorDenied] = useState(false);
    const [geoLoading, setGeoLoading] = useState(false);
    const [mobileView, setMobileView] = useState<'list' | 'map'>('list');

    const displayList = nearbyList ?? branches;
    const hasDistance = nearbyList != null;
    const selectedBranch = displayList.find((branch) => branch.id === selectedId) ?? null;
    // Package S3 for the branches on screen: nearest times on rows and the card, violet pin cores.
    const availability = useMapAvailability(displayList, audience);

    const fetchMap = useCallback(async (catId: string, side: ClientAudience | null) => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (catId) params.set('categoryId', catId);
            if (side) params.set('audience', side);
            const res = await fetch(`/api/branches/map?${params}`);
            const json = await res.json();
            if (!json?.ok) throw new Error(json?.message ?? 'Failed to load');
            const data = (json.data ?? []) as BranchItem[];
            setBranches(data);
            setNearbyList(null);
            setUserPosition(null);
            setSelectedId(null);
            setMapLoadFailed(false);
            if (!catId) {
                const categoryNames = new Map<string, string | null>();
                data.forEach((branch) => {
                    if (branch.categoryId) categoryNames.set(branch.categoryId, branch.categoryName);
                });
                setCategories(Array.from(categoryNames, ([id, name]) => ({ id, name })));
            }
        } catch (e) {
            logError('MapPage', 'Fetch map failed', e);
            setBranches([]);
            setNearbyList(null);
            setMapLoadFailed(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchMap(categoryId, audience);
    }, [audience, categoryId, fetchMap]);

    useEffect(() => {
        let destroyed = false;
        (async () => {
            if (!mapRef.current) return;
            try {
                const ymaps = (await loadYandexMaps(yandexMapsApiKey ?? undefined)) as {
                    Map: new (el: HTMLElement, state: { center: [number, number]; zoom: number; controls: unknown[] }, options: object) => YMap;
                    Placemark: new (coords: [number, number], props: object, opts?: object) => unknown;
                    control: { ZoomControl: new (opts: object) => unknown; GeolocationControl?: new (opts: object) => unknown };
                };
                if (destroyed || !mapRef.current) return;
                const map = new ymaps.Map(mapRef.current, {
                    center: DEFAULT_CENTER,
                    zoom: DEFAULT_ZOOM,
                    controls: [],
                }, { yandexMapDisablePoiInteractivity: true }); // The places of Yandex itself: not ours to show, and their server is not in our CSP.
                const zoom = new (ymaps.control as { ZoomControl: new (o: object) => unknown }).ZoomControl({
                    options: { size: 'small', position: { right: 10, top: 10 } },
                });
                (map as unknown as { controls: { add: (c: unknown) => void } }).controls.add(zoom);
                ymapsMapRef.current = map as unknown as YMap;
                setMapReady(true);
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                const detail = e instanceof Error ? e.stack ?? msg : msg;
                logError('MapPage', 'Yandex Maps init failed', { message: msg, detail });
                setMapError(msg);
            }
        })();
        return () => {
            destroyed = true;
            placemarksRef.current = [];
            if (ymapsMapRef.current) {
                ymapsMapRef.current.destroy();
                ymapsMapRef.current = null;
            }
            setMapReady(false);
        };
    }, [yandexMapsApiKey]);

    useEffect(() => {
        if (!mapReady || !ymapsMapRef.current) return;
        const ym = (window as unknown as { ymaps?: YandexApi }).ymaps;
        if (!ym) return;
        const map = ymapsMapRef.current;
        const list = displayList;
        try {
            map.geoObjects.removeAll();
        } catch {}
        placemarksRef.current = [];
        list.forEach((b) => {
            // Ink pins with a violet core when the branch has a free start today (§5.8). The card
            // under the map replaces the Yandex balloon, so the pin only selects.
            const selected = selectedId === b.id;
            const free = Boolean(availability.get(b.id)?.freeToday);
            const size = selected ? 30 : 22;
            const options = ym.templateLayoutFactory
                ? {
                      iconLayout: ym.templateLayoutFactory.createClass(
                          branchPinHtml({ label: branchPinLabel(b, free, t as (key: string, fallback?: string) => string), selected, free }),
                      ),
                      iconShape: { type: 'Circle', coordinates: [0, 0], radius: size / 2 + 4 },
                      hasBalloon: false,
                      zIndex: selected ? 700 : free ? 650 : 600,
                  }
                : { preset: 'islands#blackCircleDotIcon', hasBalloon: false };
            const pm = new ym.Placemark([b.lat, b.lon], { hintContent: escapeHtml(branchPinLabel(b, free, t as (key: string, fallback?: string) => string)) }, options);
            (pm as { events: { add: (type: string, fn: () => void) => void } }).events.add('click', () => setSelectedId(b.id));
            map.geoObjects.add(pm);
            placemarksRef.current.push(pm);
        });
        // Метка «Вы здесь» — зелёный круг (preset + iconColor в options), филиалы — красные булавки
        if (userPosition) {
            const userPm = new ym.Placemark(
                [userPosition.lat, userPosition.lon],
                { balloonContentBody: escapeHtml(t('common.map.youAreHere', 'Вы здесь')) },
                { preset: 'islands#circleDotIcon', iconColor: '#22c55e' }
            );
            map.geoObjects.add(userPm);
            placemarksRef.current.push(userPm);
        }
    }, [mapReady, displayList, userPosition, selectedId, availability, t]);

    const handleBranchSelect = useCallback((branch: BranchItem) => {
        setSelectedId(branch.id);
        wantedZoomRef.current = NEARBY_ZOOM;
        ymapsMapRef.current?.setCenter([branch.lat, branch.lon], NEARBY_ZOOM, { duration: 200 });
    }, []);

    useEffect(() => {
        if (mobileView !== 'map' || !mapReady) return;
        const timeoutId = window.setTimeout(() => {
            const map = ymapsMapRef.current;
            map?.container?.fitToViewport();
            const zoom = wantedZoomRef.current;
            wantedZoomRef.current = undefined;
            // Where the card takes most of the map (a phone), the chosen salon is moved to the part above the card.
            const card = cardRef.current;
            if (!map?.margin || !card || !selectedBranch || card.offsetWidth * 2 <= (mapRef.current?.offsetWidth ?? 0)) return;
            map.margin.setDefaultMargin([0, 0, card.offsetHeight + YANDEX_MARKS_HEIGHT, 0]);
            map.setCenter([selectedBranch.lat, selectedBranch.lon], zoom, { duration: 200, useMapMargin: true });
        }, 0);
        return () => window.clearTimeout(timeoutId);
    }, [mapReady, mobileView, selectedBranch]);

    const handleFindNearest = useCallback(() => {
        setGeoError(null);
        setGeoErrorDenied(false);
        if (!navigator.geolocation) {
            setGeoError(t('common.map.geoError', 'Не удалось определить местоположение'));
            return;
        }
        setGeoLoading(true);
        // enableHighAccuracy: false — быстрее ответ по сети/сотовой, меньше таймаутов в помещении
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                setGeoLoading(false);
                const lat = pos.coords.latitude;
                const lon = pos.coords.longitude;
                setUserPosition({ lat, lon });
                try {
                    const params = new URLSearchParams({ lat: String(lat), lon: String(lon), limit: '20' });
                    if (categoryId) params.set('categoryId', categoryId);
                    if (audience) params.set('audience', audience);
                    const res = await fetch(`/api/branches/nearby?${params}`);
                    const json = await res.json();
                    if (!json?.ok) throw new Error(json?.message ?? 'Failed');
                    const data = (json.data ?? []) as BranchItem[];
                    setNearbyList(data);
                    setSelectedId(data[0]?.id ?? null);
                    if (data.length === 0) {
                        setGeoError(t('common.map.nearbyEmpty', 'В радиусе 20 км филиалов не найдено. Выберите филиал из списка слева.'));
                    } else {
                        setGeoError(null);
                        if (data[0] && ymapsMapRef.current) {
                            wantedZoomRef.current = NEARBY_ZOOM;
                            ymapsMapRef.current.setCenter([data[0].lat, data[0].lon], NEARBY_ZOOM, { duration: 300 });
                        }
                        listContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                } catch (e) {
                    logError('MapPage', 'Nearby fetch failed', e);
                    setGeoError(t('common.map.nearbyFetchError', 'Ошибка при поиске ближайших филиалов. Попробуйте позже.'));
                }
            },
            (err: GeolocationPositionError) => {
                setGeoLoading(false);
                // 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT
                if (err.code === 1) {
                    setGeoError(t('common.map.geoDenied', 'Доступ к геолокации запрещён. Выберите филиал из списка.'));
                    setGeoErrorDenied(true);
                } else {
                    setGeoError(t('common.map.geoUnavailable', 'Не удалось определить местоположение. Убедитесь, что геолокация включена на устройстве, и попробуйте снова.'));
                }
            },
            { enableHighAccuracy: false, timeout: 20000, maximumAge: 300000 }
        );
    }, [audience, categoryId, t]);

    return (
        <section className="mx-auto w-full max-w-[var(--container-xl)] px-4 py-5 sm:px-5 sm:py-7 lg:px-6 lg:py-8">
            <div className="mb-5 flex flex-col gap-4 lg:mb-6 lg:flex-row lg:items-end lg:justify-between">
                <div className="max-w-[42rem]">
                    <h1 className="kz-type-title text-[var(--text-primary)]">
                        {t('common.map.title', 'Заведения на карте')}
                    </h1>
                    <p className="kz-type-body mt-2 text-[var(--text-secondary)]">
                        {t('common.map.description', 'Выберите заведение рядом и запишитесь онлайн.')}
                    </p>
                    <AudienceSwitch
                        value={audience}
                        onChange={(value) => void chooseAudience(value)}
                        disabled={audienceSaving}
                        className="mt-3 w-full sm:w-auto"
                    />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row lg:justify-end">
                    <label className="sr-only" htmlFor="map-category-filter">
                        {t('common.map.categoryLabel', 'Категория')}
                    </label>
                    <select
                        id="map-category-filter"
                        value={categoryId}
                        onChange={(event) => setCategoryId(event.target.value)}
                        className="min-h-11 rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    >
                        <option value="">{t('common.map.allCategories', 'Все категории')}</option>
                        {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                                {categoryName(category.id, category.name, locale)}
                            </option>
                        ))}
                    </select>
                    <button
                        type="button"
                        onClick={handleFindNearest}
                        disabled={geoLoading}
                        className={buttonStyles({ variant: 'outline', className: 'disabled:cursor-wait' })}
                    >
                        <LocationIcon />
                        {geoLoading ? t('common.map.geoLocating', 'Определяем местоположение...') : t('common.map.findNearest', 'Ближайший ко мне')}
                    </button>
                </div>
            </div>

            {geoError ? (
                <div className="mb-4 rounded-[var(--radius-md)] border border-[color:color-mix(in_srgb,var(--status-warning)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warning)_10%,var(--surface-card))] px-4 py-3" role="alert">
                    <p className="text-sm font-medium text-[var(--text-primary)]">{geoError}</p>
                    {geoErrorDenied ? (
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                            {t('common.map.geoDeniedHint', 'Чтобы включить: нажмите на значок замка или «i» в адресной строке → Настройки сайта → Местоположение → Разрешить, затем нажмите кнопку снова.')}
                        </p>
                    ) : null}
                </div>
            ) : null}

            <SegmentedControl
                className="mb-4 lg:hidden"
                fullWidth
                ariaLabel={t('common.map.viewMode', 'Режим просмотра')}
                value={mobileView}
                onChange={setMobileView}
                options={[
                    { value: 'list', label: t('common.map.listView', 'Список') },
                    { value: 'map', label: t('common.map.mapView', 'Карта') },
                ]}
            />

            <div className="grid gap-4 lg:grid-cols-[minmax(20rem,0.72fr)_minmax(0,1.55fr)] lg:items-stretch">
                <div
                    ref={listContainerRef}
                    className={`${mobileView === 'map' ? 'hidden lg:flex' : 'flex'} min-w-0 flex-col lg:h-[680px] lg:overflow-y-auto`}
                >
                    <div className="mb-2 px-1">
                        <h2 className="kz-type-headline text-[var(--text-primary)]">
                            {hasDistance ? t('common.map.nearbyTitle', 'Ближайшие филиалы') : t('common.map.resultsTitle', 'Доступные филиалы')}
                        </h2>
                        <p className="kz-type-caption mt-0.5 text-[var(--text-muted)]">
                            {t('common.map.selectHint', 'Выберите карточку, чтобы показать её на карте')}
                        </p>
                    </div>

                    {loading ? (
                        <div className="space-y-2" aria-label={t('common.loading', 'Загрузка...')} data-testid="map-list-loading">
                            {[0, 1, 2, 3].map((item) => (
                                <MapBranchRowSkeleton key={item} withStrip={false} />
                            ))}
                        </div>
                    ) : mapLoadFailed ? (
                        <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-5 text-center" role="alert">
                            <p className="kz-type-body-strong text-[var(--text-primary)]">
                                {t('common.map.branchesFetchError', 'Не удалось загрузить филиалы. Попробуйте обновить список.')}
                            </p>
                            <button
                                type="button"
                                onClick={() => fetchMap(categoryId, audience)}
                                className={buttonStyles({ variant: 'primary', className: 'mt-4' })}
                            >
                                {t('common.map.retryBranches', 'Попробовать снова')}
                            </button>
                        </div>
                    ) : displayList.length === 0 && audience && !categoryId && !hasDistance ? (
                        <AudienceEmptyState compact audience={audience} onSwitch={(value) => void chooseAudience(value)} />
                    ) : displayList.length === 0 ? (
                        <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-6 text-center">
                            <p className="kz-type-body-strong text-[var(--text-primary)]">{t('common.map.emptyTitle', 'Филиалы не найдены')}</p>
                            <p className="kz-type-caption mt-1 text-[var(--text-secondary)]">{t('common.map.emptyHint', 'Попробуйте выбрать другую категорию.')}</p>
                        </div>
                    ) : (
                        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                            {displayList.map((branch, index) => (
                                <li key={branch.id}>
                                    <MapBranchRow
                                        branch={branch}
                                        availability={availability.get(branch.id)}
                                        selected={selectedId === branch.id}
                                        eager={index < 2}
                                        onSelect={() => {
                                            // The row shows the branch on the map with its card (M6 #2); on
                                            // phones that means switching to the map view.
                                            handleBranchSelect(branch);
                                            setMobileView('map');
                                        }}
                                    />
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                <div className={`${mobileView === 'list' ? 'hidden lg:block' : 'block'} relative h-[min(72vh,44rem)] min-h-[30rem] min-w-0 overflow-hidden rounded-[var(--radius-card)] bg-[var(--surface-raised)] lg:h-[680px]`}>
                    {!mapReady ? (
                        <div className={`absolute inset-0 z-10 flex flex-col items-center gap-3 bg-[var(--surface-raised)] p-5 text-[var(--text-secondary)] ${selectedBranch ? 'justify-start pt-12' : 'justify-center'}`}>
                            {mapError ? (
                                <div role="alert" data-testid="map-provider-unavailable" className="max-w-md text-center">
                                    <p className="kz-type-body-strong text-[var(--text-primary)]">{t('common.map.unavailableTitle', 'Карта временно недоступна')}</p>
                                    <p className="kz-type-caption mt-2">{t('common.map.unavailableHint', 'Выберите филиал из списка — запись продолжает работать.')}</p>
                                </div>
                            ) : (
                                <>
                                    <span className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--ink-fill)] motion-reduce:animate-none" aria-hidden="true" />
                                    <p className="kz-type-caption">{t('common.map.loadingMap', 'Загрузка карты...')}</p>
                                </>
                            )}
                        </div>
                    ) : null}
                    <div ref={mapRef} className="h-full min-h-[30rem] w-full" />

                    {selectedBranch ? (
                        <MapBranchCard
                            key={selectedBranch.id}
                            ref={cardRef}
                            branch={selectedBranch}
                            availability={availability.get(selectedBranch.id)}
                            // Above the «карта недоступна» veil too: «Записаться» must stay reachable without the map.
                            className="kz-sheet-in absolute bottom-10 left-3 right-3 z-20 sm:left-4 sm:right-auto sm:w-[22rem]"
                        />
                    ) : null}
                </div>
            </div>
            <FavoritesRoot />
        </section>
    );
}

function LocationIcon() {
    return (
        <svg className="h-4 w-4 shrink-0" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 21s6-4.35 6-11a6 6 0 10-12 0c0 6.65 6 11 6 11z" />
            <circle cx="12" cy="10" r="2" strokeWidth={2} />
        </svg>
    );
}




