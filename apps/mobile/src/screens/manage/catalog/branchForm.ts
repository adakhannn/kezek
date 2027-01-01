import { isRankingCity, type RankingCity } from '@shared-client/rankings';

import type { MobileI18nKey } from '../../../i18n';
import type { BranchForEdit, ContactFields } from './catalogApi';

export type ContactField = keyof ContactFields;
/** The branch form (the website's dashboard/branches/BranchForm.tsx); coordinates as typed. */
export type BranchFormState = {
    name: string;
    address: string;
    is_active: boolean;
    lat: string;
    lon: string;
    contact_phone: string;
    contact_whatsapp: string;
    contact_email: string;
    website_url: string;
    inherit_business_contacts: boolean;
    /**
     * The city for the masters ranking (docs/RATINGS_V2.md §3), edited only on an existing branch, as the
     * website. undefined: a new branch or an older server (then the server takes it from the coordinates).
     */
    city?: RankingCity | null;
};

export const NEW_BRANCH_FORM: BranchFormState = {
    name: '',
    address: '',
    is_active: true,
    lat: '',
    lon: '',
    contact_phone: '',
    contact_whatsapp: '',
    contact_email: '',
    website_url: '',
    inherit_business_contacts: true,
};

export function branchFormFrom(branch: BranchForEdit['branch']): BranchFormState {
    return {
        name: branch.name,
        address: branch.address ?? '',
        is_active: branch.is_active,
        lat: branch.lat == null ? '' : String(branch.lat),
        lon: branch.lon == null ? '' : String(branch.lon),
        contact_phone: branch.contact_phone ?? '',
        contact_whatsapp: branch.contact_whatsapp ?? '',
        contact_email: branch.contact_email ?? '',
        website_url: branch.website_url ?? '',
        inherit_business_contacts: branch.inherit_business_contacts !== false,
        city: 'city' in branch ? (isRankingCity(branch.city) ? branch.city : null) : undefined,
    };
}

/**
 * What a contact field shows: the branch's own value, else (while inheriting) the business's, so the
 * owner sees the number clients get. Editing the field writes the branch's own value.
 */
export function contactDisplayValue(form: BranchFormState, field: ContactField, business: ContactFields): string {
    if (form[field]) return form[field];
    if (!form.inherit_business_contacts) return '';
    return business[field] ?? '';
}

/** The hint under an empty, inherited contact field (null when the branch has its own value). */
export function contactHelperKey(form: BranchFormState, field: ContactField, business: ContactFields): MobileI18nKey | null {
    if (!form.inherit_business_contacts || form[field]) return null;
    return business[field]
        ? 'catalog.branches.form.contacts.inheritedValue'
        : 'catalog.branches.form.contacts.missingBusinessValue';
}

export type Coordinates = { lat: number | null; lon: number | null };

function coordinate(value: string): number | null | undefined {
    const raw = value.trim().replace(',', '.');
    if (raw === '') return null;
    const number = Number(raw);
    return Number.isFinite(number) ? number : undefined;
}

/** Both coordinates or neither, in range (the API's rule); null when they cannot be sent. */
export function parseCoordinates(lat: string, lon: string): Coordinates | null {
    const la = coordinate(lat);
    const lo = coordinate(lon);
    if (la === undefined || lo === undefined) return null;
    if ((la === null) !== (lo === null)) return null;
    if (la !== null && (la < -90 || la > 90)) return null;
    if (lo !== null && (lo < -180 || lo > 180)) return null;
    return { lat: la, lon: lo };
}

/**
 * The body of POST /api/branches/create or /api/branches/[id]/update: the website's fields, only the
 * keys the strict update schema accepts. Null when the coordinates are invalid.
 */
export function buildBranchPayload(form: BranchFormState, initial?: BranchFormState) {
    const coords = parseCoordinates(form.lat, form.lon);
    if (!coords) return null;
    return {
        name: form.name.trim(),
        address: form.address.trim() || null,
        is_active: form.is_active,
        lat: coords.lat,
        lon: coords.lon,
        contact_phone: form.contact_phone,
        contact_whatsapp: form.contact_whatsapp,
        contact_email: form.contact_email,
        website_url: form.website_url,
        inherit_business_contacts: form.inherit_business_contacts,
        // Only a city the owner changed: an unchanged empty city is still taken from new coordinates.
        ...(form.city !== undefined && form.city !== initial?.city ? { city: form.city } : {}),
    };
}

type GeocodedAddress = {
    city?: string | null;
    street?: string | null;
    streetNumber?: string | null;
    name?: string | null;
    formattedAddress?: string | null;
};

/** A one-line address from the phone's reverse geocoding ("Bishkek, Chui Avenue 120"); '' when unknown. */
export function formatGeocodedAddress(place: GeocodedAddress | null | undefined): string {
    if (!place) return '';
    if (place.formattedAddress?.trim()) return place.formattedAddress.trim();
    const street = [place.street, place.streetNumber].filter((part) => part && part.trim()).join(' ');
    const line = street || place.name?.trim() || '';
    return [place.city?.trim(), line].filter(Boolean).join(', ');
}

/** The point the map picker opens on: the form's coordinates when both are set and valid. */
export function mapPickerPointFrom(form: Pick<BranchFormState, 'lat' | 'lon'>): { lat: number; lon: number } | null {
    const coords = parseCoordinates(form.lat, form.lon);
    return coords?.lat != null && coords.lon != null ? { lat: coords.lat, lon: coords.lon } : null;
}

/** The form after «Выбрать это место» on the map: the address comes back as it was left above the map, an emptied one does not wipe the form's. */
export function applyMapPick(form: BranchFormState, pick: { lat: number; lon: number; address: string }): BranchFormState {
    return { ...form, lat: pick.lat.toFixed(6), lon: pick.lon.toFixed(6), address: pick.address || form.address };
}

/**
 * The form after «Определить по геолокации»: the address that the phone knows goes into an empty field or over `suggested`, what the map or the phone has
 * written there before. What a person has typed stays.
 */
export function applyOwnPlace(form: BranchFormState, place: { lat: number; lon: number; address: string }, suggested: string | null): BranchFormState {
    const mayWrite = ['', suggested].includes(form.address.trim());
    return { ...applyMapPick(form, place), ...(mayWrite ? {} : { address: form.address }) };
}

/** The page clients book a branch from: the same link as on the website's poster of the branch. */
export function branchBookingUrl(origin: string, businessSlug: string, branchId: string): string {
    return `${origin.replace(/\/+$/, '')}/b/${encodeURIComponent(businessSlug)}?branch=${encodeURIComponent(branchId)}`;
}

/** The rating advice the website's BranchRatingCard shows for a score. */
export function ratingAdviceKey(score: number | null | undefined): MobileI18nKey {
    if (typeof score !== 'number') return 'catalog.branch.rating.advice.noScore';
    if (score < 60) return 'catalog.branch.rating.advice.low';
    if (score < 80) return 'catalog.branch.rating.advice.medium';
    return 'catalog.branch.rating.advice.high';
}
