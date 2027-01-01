import { useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import * as Location from 'expo-location';
import { MAX_PLACE_WORDS, MIN_PLACE_WORDS, PLACE_ZOOM, readFoundPlaces, type MapPlace } from '@shared-client/mapPlaces';

import { useLanguage } from '../../../../i18n';
import { apiRequest } from '../../../../lib/api';
import { knowsTheEntrance, readPositionFix } from '../../../../lib/positionFix';
import type { LatLon, MapPickerCommand, MapPickerEvent } from './mapPickerBridge';

/** The marked entrance and the words of its address; `suggested` is what the map itself wrote there last: only this may be written over. */
export type MapPick = LatLon & { address: string; suggested: string | null };

/** The address of a marked point is waited for this long; then it is typed by hand. */
const NAMING_MS = 6000;

async function askPlaces(question: Record<string, string>): Promise<MapPlace[]> {
    const answer = await apiRequest<{ data?: { places?: MapPlace[] } }>(`/map/places?${new URLSearchParams(question).toString()}`);
    if (!answer.data?.places) throw new Error('no places in the answer');
    return answer.data.places;
}

async function addressOf(point: LatLon): Promise<string | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<MapPlace[]>((resolve) => { timer = setTimeout(() => resolve([]), NAMING_MS); });
    const asked = askPlaces({ lat: String(point.lat), lon: String(point.lon) }).catch((): MapPlace[] => []);
    const [place] = await Promise.race([asked, late]).finally(() => clearTimeout(timer));
    return place?.address ?? null;
}

/** What the picker knows and does; the same rules as on the website (docs/MAP.md): what a person has typed is never changed by the map. */
export function usePlacePicker({ opensWith, send }: {
    opensWith: Omit<MapPick, keyof LatLon> & { point: LatLon | null };
    send: (command: MapPickerCommand) => void;
}) {
    const { t } = useLanguage();
    const [address, setAddress] = useState(opensWith.address);
    const [point, setPoint] = useState(opensWith.point);
    const [busy, setBusy] = useState<'search' | 'here' | null>(null);
    /** The address of the mark is being asked for. */
    const [naming, setNaming] = useState(false);
    /** `stays`: the map has not put the mark, so one from before stands where it stood. */
    const [note, setNote] = useState<{ text: string; stays?: true } | null>(null);
    const [choices, setChoices] = useState<MapPlace[]>([]);
    /** The words in the field now: an answer comes later than they were read. */
    const words = useRef(opensWith.address);
    const suggested = useRef(opensWith.suggested);
    const centre = useRef<LatLon | null>(null);
    /** Grows with every mark and every question: an answer that comes too late is left alone. */
    const step = useRef(0);
    /** The words whose place is being looked for. */
    const sought = useRef<string | null>(null);
    // A map that was closed asks for nothing more.
    useEffect(() => () => { step.current += 1; }, []);

    /** Something new: what was asked before has no say any more. */
    const begin = () => {
        setNote(null);
        setChoices([]);
        setNaming(false);
        setBusy(null);
        sought.current = null;
        return ++step.current;
    };
    const write = (text: string) => {
        words.current = text;
        setAddress(text);
    };
    const mayWrite = () => ['', suggested.current].includes(words.current.trim());

    const mark = async (place: LatLon, now: number) => {
        setPoint(place);
        if (!mayWrite()) return;
        setNaming(true);
        const found = await addressOf(place);
        if (now !== step.current) return;
        setNaming(false);
        if (!found || !mayWrite()) return;
        suggested.current = found;
        write(found);
    };

    const choose = ({ lat, lon, address: known }: MapPlace) => {
        const now = begin();
        send({ type: 'mark', lat, lon, zoom: PLACE_ZOOM.exact });
        setNote({ text: t('catalog.app.mapPicker.found', { address: known }) });
        void mark({ lat, lon }, now);
    };

    const find = async () => {
        Keyboard.dismiss();
        const question = words.current.trim().slice(0, MAX_PLACE_WORDS);
        if (sought.current === question) return;
        const now = begin();
        if (question.length < MIN_PLACE_WORDS) return setNote({ text: t('catalog.app.mapPicker.typeAddress') });
        sought.current = question;
        setBusy('search');
        try {
            const near = centre.current;
            const found = readFoundPlaces(await askPlaces({ q: question, ...(near ? { lat: String(near.lat), lon: String(near.lon) } : {}) }));
            if (now !== step.current) return;
            if (found.kind === 'mark') choose(found.place);
            else if (found.kind === 'choose') setChoices(found.places);
            else if (found.kind === 'go') {
                send({ type: 'go', lat: found.place.lat, lon: found.place.lon, zoom: PLACE_ZOOM.rough });
                setNote({ text: t('catalog.app.mapPicker.foundRough', { address: found.place.address }), stays: true });
            } else setNote({ text: t('catalog.app.mapPicker.notFound'), stays: true });
        } catch {
            if (now === step.current) setNote({ text: t('catalog.app.mapPicker.searchFailed'), stays: true });
        } finally {
            if (now === step.current) {
                sought.current = null;
                setBusy(null);
            }
        }
    };

    const here = async () => {
        if (busy === 'here') return;
        const now = begin();
        setBusy('here');
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (now !== step.current) return;
            if (permission.status !== 'granted') return setNote({ text: t('catalog.app.mapPicker.hereDenied'), stays: true });
            const fix = await readPositionFix(Location.Accuracy.High);
            if (now !== step.current) return;
            if (!fix) return setNote({ text: t('catalog.app.mapPicker.hereFailed'), stays: true });
            const place = { lat: fix.latitude, lon: fix.longitude };
            const sure = knowsTheEntrance(fix);
            send({ type: sure ? 'mark' : 'go', ...place, zoom: sure ? PLACE_ZOOM.exact : PLACE_ZOOM.rough });
            setNote(sure ? { text: t('catalog.app.mapPicker.hereDone') } : { text: t('catalog.app.mapPicker.hereRough'), stays: true });
            if (sure) void mark(place, now);
        } catch {
            if (now === step.current) setNote({ text: t('catalog.app.mapPicker.hereFailed'), stays: true });
        } finally {
            if (now === step.current) setBusy(null);
        }
    };

    return {
        address,
        point,
        busy,
        naming,
        note: note && [note.text, ...(note.stays && point ? [t('catalog.app.mapPicker.markStays')] : [])].join(' '),
        choices,
        type: (text: string) => {
            const other = text.trim() !== words.current.trim();
            write(text);
            setNote(null);
            setChoices([]);
            // Who types an address does not wait for the map's.
            setNaming(false);
            // The place of the old words is not for the new ones.
            if (other && sought.current !== null) {
                step.current += 1;
                sought.current = null;
                setBusy(null);
            }
        },
        choose,
        find,
        here,
        listen: (event: MapPickerEvent) => {
            if (event.type === 'look') centre.current = { lat: event.lat, lon: event.lon };
            if (event.type === 'pick') void mark({ lat: event.lat, lon: event.lon }, begin());
            // The address was typed in the form already: no need to ask for it again.
            if (event.type === 'ready' && !point && words.current.trim().length >= MIN_PLACE_WORDS) void find();
        },
        /** What goes back to the form; null while there is no mark. */
        take: (): MapPick | null => point && { ...point, address: words.current.trim(), suggested: suggested.current },
    };
}
