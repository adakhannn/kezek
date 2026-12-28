import { isValidTimeZone } from '@shared-client/timezone';
import { z } from 'zod';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { BUSINESS_DESCRIPTION_MAX, descriptionLength } from '@/lib/businessProfile';

const contactShape = {
    contact_phone: z.string().max(100).nullable().optional(),
    contact_whatsapp: z.string().max(100).nullable().optional(),
    contact_email: z.string().max(254).nullable().optional(),
    website_url: z.string().max(2048).nullable().optional(),
};

export const publicContactPatchSchema = z.object(contactShape).strict()
    .refine((value) => Object.keys(value).length > 0, 'Укажите поля для изменения');

/** businesses.tz: an IANA zone the runtime knows (PostgreSQL checks it again, DB-16; ARCH-11). */
export const businessTimeZoneSchema = z.string().max(64).refine(isValidTimeZone, 'Неизвестный часовой пояс');

/** businesses.description (package 3): plain text, at most 500 characters after trimming; empty clears it. */
export const businessDescriptionSchema = z.string().max(5000)
    .refine((value) => descriptionLength(value) <= BUSINESS_DESCRIPTION_MAX, serverBusinessRu['server.business.descriptionTooLong']);

/** Who a salon or a service is for (docs/AUDIENCE_SPLIT.md). */
export const businessAudienceSchema = z.enum(['women', 'men', 'all'], { message: serverCommonRu['server.common.audienceInvalid'] });

/** The owner's business settings form: public contacts, the time zone and the description (PATCH semantics). */
export const businessSettingsPatchSchema = z.object({
    ...contactShape,
    tz: businessTimeZoneSchema.optional(),
    description: businessDescriptionSchema.nullable().optional(),
    /** Masters open the day's shift within this many metres of the branch; null switches it off. */
    shift_open_radius_m: z.number().int().min(50).max(5000).nullable().optional(),
    /** Who the salon is for; clients who chose the other side do not see it in the catalog. */
    audience: businessAudienceSchema.optional(),
    /** The owner keeps the business out of the masters ranking (docs/RATINGS_V2.md §3). */
    rankingOptOut: z.boolean().optional(),
    /** Ask clients for a review after the visit (docs/REVIEW_REQUESTS.md); default on. */
    reviewRequests: z.boolean().optional(),
    /**
     * The live queue (docs/WALK_IN_QUEUE.md §6): off / staff (reception and masters) / clients (also clients
     * themselves), and its limits. Same bounds as businesses_walk_in_settings_check; joinRadiusM null = no check.
     */
    walkInQueue: z.object({
        mode: z.enum(['off', 'staff', 'clients']).optional(),
        maxWaiting: z.number().int().min(1).max(20).optional(),
        maxWaitMin: z.number().int().min(15).max(480).optional(),
        callTimeoutMin: z.number().int().min(1).max(30).optional(),
        joinRadiusM: z.number().int().min(50).max(5000).nullable().optional(),
        requiresShift: z.boolean().optional(),
    }).strict().optional(),
}).strict()
    .refine((value) => Object.keys(value).length > 0, 'Укажите поля для изменения');

/** branches.city (docs/RATINGS_V2.md §3). */
export const branchCitySchema = z.enum(['osh', 'bishkek', 'other'], { message: serverCommonRu['server.common.branchCityInvalid'] });

// Every update endpoint uses PATCH semantics, including legacy POST/PUT aliases.
// Omitted fields are preserved; null explicitly clears nullable fields.
export const branchUpdateSchema = z.object({
    ...contactShape,
    name: z.string().trim().min(1, 'Имя обязательно').max(200).optional(),
    address: z.string().trim().max(2000).nullable().optional(),
    is_active: z.boolean().optional(),
    inherit_business_contacts: z.boolean().optional(),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lon: z.number().finite().min(-180).max(180).nullable().optional(),
    directory_links: z.record(z.string(), z.string().max(2048).nullable()).optional(),
    /** City for the masters ranking (docs/RATINGS_V2.md §3); null = not ranked. */
    city: branchCitySchema.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Укажите поля для изменения')
    .refine((value) => {
        const latPresent = Object.hasOwn(value, 'lat');
        const lonPresent = Object.hasOwn(value, 'lon');
        return latPresent === lonPresent && (!latPresent || (value.lat === null) === (value.lon === null));
    }, 'Координаты lat и lon передаются вместе: два числа или два null');

export const businessUpdateSchema = z.object({
    ...contactShape,
    name: z.string().trim().min(1).max(200).optional(),
    slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(200).optional(),
    categories: z.array(z.string().trim().min(1)).max(100).nullable().optional(),
    address: z.string().trim().max(2000).nullable().optional(),
    phones: z.array(z.string().trim().min(1).max(100)).max(100).nullable().optional(),
    is_approved: z.boolean().optional(),
    /** false: only by the link, in no list (docs/EXAMPLE_PLACE.md). */
    in_catalog: z.boolean().optional(),
    audience: businessAudienceSchema.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Укажите поля для изменения');
