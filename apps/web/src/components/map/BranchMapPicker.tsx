'use client';

import { MAX_PLACE_WORDS, MIN_PLACE_WORDS, PLACE_ZOOM, readFoundPlaces, type MapPlace } from '@shared-client/mapPlaces';
import { LocateFixed, Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { MapZoom } from './MapZoom';
import { useMapCanvas } from './useMapCanvas';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';

type Point = { lat: number; lon: number };

type Props = {
    /** The marked entrance of the branch; null until it is marked. */
    lat: number | null;
    lon: number | null;
    /** What stands in the address field of the form: the search looks for it. */
    address: string;
    onPoint: (point: Point) => void;
    /** The address of the marked place, only while the field is empty or still holds what the map wrote there itself. Left out: the form wants no address. */
    onAddress?: (address: string) => void;
    /** While a place is being looked for, the old mark still stands under the new address: the form must not be saved. */
    onSearching?: (searching: boolean) => void;
};

/** A phone that knows the place worse than this does not put the mark, it only brings the map there. */
const SURE_WITHIN_METRES = 100;

async function askPlaces(question: Record<string, string>): Promise<MapPlace[]> {
    const response = await fetch(`/api/map/places?${new URLSearchParams(question)}`);
    const answer = await response.json() as { data?: { places?: MapPlace[] } };
    if (!response.ok || !answer.data?.places) throw new Error(`HTTP ${response.status}`);
    return answer.data.places;
}

function entrancePin(label: string): HTMLElement {
    const pin = document.createElement('div');
    pin.setAttribute('role', 'img');
    pin.setAttribute('aria-label', label);
    pin.dataset.testid = 'map-entrance';
    pin.style.cssText = 'width:36px;height:46px;cursor:grab';
    pin.innerHTML =
        '<svg viewBox="0 0 36 46" width="36" height="46" aria-hidden="true">' +
        '<path d="M18 45C18 45 34 29.5 34 17.5A16 16 0 1 0 2 17.5C2 29.5 18 45 18 45Z" fill="var(--ink-fill)" stroke="var(--surface-canvas)" stroke-width="2"/>' +
        '<circle cx="18" cy="17.5" r="6.5" fill="var(--free)" stroke="var(--surface-card)" stroke-width="2"/></svg>';
    return pin;
}

/** Where the entrance of a branch is: found by the address, by the phone that stands there, or pressed on the map (docs/MAP.md). */
export function BranchMapPicker({ lat, lon, address, onPoint, onAddress, onSearching }: Props) {
    const { t } = useLanguage();
    const { boxRef, shown, state, retry } = useMapCanvas({ start: lat && lon ? { lat, lon, zoom: 16 } : null });
    /** The words whose place is being looked for; other words in the field end that search. */
    const [sought, setSought] = useState<string | null>(null);
    const searching = sought === address.trim();
    const [locating, setLocating] = useState(false);
    /** `stays`: the map has not put the mark, so one from before stands where it stood. */
    const [note, setNote] = useState<{ text: string; stays?: true } | null>(null);
    const [choices, setChoices] = useState<MapPlace[]>([]);
    const marked = Boolean(lat && lon);

    const formRef = useRef({ address, onPoint, onAddress, onSearching });
    useEffect(() => { formRef.current = { address, onPoint, onAddress, onSearching }; });
    useEffect(() => { formRef.current.onSearching?.(searching); }, [searching]);
    /** What the map itself has written into the address field. */
    const writtenRef = useRef<string | null>(null);
    /** Grows with every mark and every question: an answer that comes too late is left alone. */
    const stepRef = useRef(0);

    /** Something new: what was asked before has no say any more. */
    const begin = useCallback(() => {
        setNote(null);
        setChoices([]);
        setSought(null);
        setLocating(false);
        return ++stepRef.current;
    }, []);
    useEffect(() => () => { stepRef.current += 1; }, []);

    const mark = useCallback(async (point: Point, step: number) => {
        formRef.current.onPoint(point);
        // What a person has typed is never changed.
        const mayWrite = () => formRef.current.onAddress !== undefined && [writtenRef.current, ''].includes(formRef.current.address.trim());
        if (!mayWrite()) return;
        const [place] = await askPlaces({ lat: String(point.lat), lon: String(point.lon) }).catch(() => []);
        if (!place || step !== stepRef.current || !mayWrite()) return;
        writtenRef.current = place.address;
        formRef.current.onAddress?.(place.address);
    }, []);

    useEffect(() => {
        if (!shown) return;
        const { map } = shown;
        const subscription = map.on('click', (event) => {
            // A press on the mark itself is the beginning of a move that did not happen.
            if (event.originalEvent.target instanceof Element && event.originalEvent.target.closest('.maplibregl-marker')) return;
            void mark({ lat: event.lngLat.lat, lon: event.lngLat.lng }, begin());
        });
        return () => subscription.unsubscribe();
    }, [shown, mark, begin]);

    useEffect(() => {
        if (!shown || !lat || !lon) return;
        const { map, library } = shown;
        const marker = new library.Marker({ element: entrancePin(t('branches.map.markLabel')), anchor: 'bottom', draggable: true })
            .setLngLat([lon, lat])
            .addTo(map);
        // An answer that puts the mark elsewhere must not take it out of the hand.
        marker.on('dragstart', () => { begin(); });
        marker.on('dragend', () => {
            const place = marker.getLngLat();
            void mark({ lat: place.lat, lon: place.lng }, begin());
        });
        return () => { marker.remove(); };
    }, [shown, lat, lon, mark, begin, t]);

    const goTo = (point: Point, zoom: number) => shown?.map.flyTo({ center: [point.lon, point.lat], zoom, duration: 700 });

    const choose = (place: MapPlace) => {
        const step = begin();
        goTo(place, PLACE_ZOOM.exact);
        setNote({ text: t('branches.map.found').replace('{address}', place.address) });
        void mark({ lat: place.lat, lon: place.lon }, step);
    };

    async function find() {
        const words = address.trim();
        const step = begin();
        if (!shown || words.length < MIN_PLACE_WORDS) return setNote({ text: t('branches.map.typeAddress') });
        // The place of the old words is not for an address that was changed meanwhile.
        const wanted = () => step === stepRef.current && formRef.current.address.trim() === words;
        setSought(words);
        try {
            const centre = shown.map.getCenter();
            const found = readFoundPlaces(await askPlaces({ q: words.slice(0, MAX_PLACE_WORDS), lat: String(centre.lat), lon: String(centre.lng) }));
            if (!wanted()) return;
            if (found.kind === 'mark') choose(found.place);
            else if (found.kind === 'choose') {
                setChoices(found.places);
                setNote({ text: t('branches.map.choose'), stays: true });
            } else if (found.kind === 'go') {
                goTo(found.place, PLACE_ZOOM.rough);
                setNote({ text: t('branches.map.foundRough').replace('{address}', found.place.address), stays: true });
            } else setNote({ text: t('branches.map.notFound'), stays: true });
        } catch {
            if (wanted()) setNote({ text: t('branches.map.searchFailed'), stays: true });
        } finally {
            if (step === stepRef.current) setSought(null);
        }
    }

    function here() {
        const step = begin();
        if (!navigator.geolocation) return setNote({ text: t('branches.map.hereFailed'), stays: true });
        setLocating(true);
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                // The phone thinks for up to fifteen seconds: an entrance marked meanwhile stays.
                if (step !== stepRef.current) return;
                const sure = coords.accuracy <= SURE_WITHIN_METRES;
                const point = { lat: coords.latitude, lon: coords.longitude };
                setLocating(false);
                goTo(point, sure ? PLACE_ZOOM.exact : PLACE_ZOOM.rough);
                setNote(sure ? { text: t('branches.map.hereDone') } : { text: t('branches.map.hereRough'), stays: true });
                if (sure) void mark(point, step);
            },
            (problem) => {
                if (step !== stepRef.current) return;
                setLocating(false);
                setNote({ text: t(problem.code === 1 ? 'branches.map.hereDenied' : 'branches.map.hereFailed'), stays: true });
            },
            { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
        );
    }

    const noMap = !shown || state === 'failed';
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" size="sm" className="grow sm:grow-0" disabled={noMap || searching} isLoading={searching}
                    leadingIcon={<Search size={16} aria-hidden="true" />} onClick={() => void find()}>
                    {t('branches.map.find')}
                </Button>
                <Button type="button" variant="secondary" size="sm" className="grow sm:grow-0" disabled={noMap || locating} isLoading={locating}
                    leadingIcon={<LocateFixed size={16} aria-hidden="true" />} onClick={here}>
                    {t('branches.map.here')}
                </Button>
            </div>

            <div role="status" aria-live="polite">
                {note ? <p className="type-caption text-[var(--text-primary)]">{note.text}</p> : null}
            </div>
            {choices.length > 0 ? (
                <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-default)]">
                    {choices.map((place) => (
                        <li key={`${place.lat} ${place.lon}`}>
                            <button type="button" onClick={() => choose(place)}
                                className="min-h-11 w-full bg-[var(--surface-card)] px-3 py-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-raised)]">
                                {place.name ? <span className="block font-medium">{place.name}</span> : null}
                                {place.address}
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}

            <div className="kz-map relative h-72 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-raised)] sm:h-80">
                <div ref={boxRef} className="h-full w-full" />
                {shown && state === 'ready' ? <MapZoom map={shown.map} /> : null}
                {state === 'ready' ? null : (
                    <div className="absolute inset-0 z-[4] flex items-center justify-center bg-[var(--surface-raised)] p-4 text-center">
                        {state === 'loading' ? (
                            <p className="type-caption text-[var(--text-secondary)]">{t('common.map.loadingMap', 'Загрузка карты...')}</p>
                        ) : (
                            <div role="alert">
                                <p className="font-medium text-[var(--text-primary)]">{t('branches.map.errorTitle', 'Не удалось загрузить карту')}</p>
                                <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('branches.map.errorDescription')}</p>
                                <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={retry}>{t('branches.map.retry', 'Повторить загрузку карты')}</Button>
                            </div>
                        )}
                    </div>
                )}
            </div>
            <p aria-live="polite" className="type-caption text-[var(--text-secondary)]">{t(!marked ? 'branches.map.hint' : note?.stays ? 'branches.map.markStays' : 'branches.map.marked')}</p>
        </div>
    );
}
