import { z } from 'zod';

import { uuidSchema } from '@/lib/validation/schemas';

/** Up to five services in one visit, each once (the SQL takes them in this order). */
const serviceIds = z.array(uuidSchema).min(1).max(5)
    .refine(ids => new Set(ids).size === ids.length, { message: 'Each service only once' });

/** GET /api/queue/preview: a master (staff_id) or «any master» (any=1); service_id repeats. */
export const queuePreviewQuerySchema = z.object({
    branch_id: uuidSchema,
    staff_id: uuidSchema.optional(),
    any: z.literal('1').optional(),
    service_id: z.union([uuidSchema, z.array(uuidSchema)]).transform(value => Array.isArray(value) ? value : [value]),
}).strict().refine(query => Boolean(query.staff_id) !== Boolean(query.any), {
    message: 'Pass staff_id or any=1', path: ['staff_id'],
}).refine(query => query.service_id.length <= 5 && new Set(query.service_id).size === query.service_id.length, {
    message: 'Up to five different services', path: ['service_id'],
});

/** GET /api/reception/visit/preview: the client at the tablet; the branch is the tablet's, and every master is asked at once. */
export const visitPreviewQuerySchema = z.object({
    service_id: z.union([uuidSchema, z.array(uuidSchema)]).transform(value => Array.isArray(value) ? value : [value]),
}).strict().refine(query => query.service_id.length <= 5 && new Set(query.service_id).size === query.service_id.length, {
    message: 'Up to five different services', path: ['service_id'],
});

/** POST /api/reception/visit/join: a master or null, «Любой мастер». */
export const visitJoinSchema = z.object({ staff_id: uuidSchema.nullable(), service_ids: serviceIds }).strict();

/** GET /api/queue/availability: whether a salon page shows «Живая очередь». */
export const queueAvailabilityQuerySchema = z.object({ biz_id: uuidSchema }).strict();

/** POST /api/queue/join: the client queues themself; the phone's position is checked against the branch. */
export const queueJoinSchema = z.object({
    branch_id: uuidSchema,
    staff_id: uuidSchema.nullable(),
    service_ids: serviceIds,
    lat: z.number().min(-90).max(90).nullable().optional(),
    lon: z.number().min(-180).max(180).nullable().optional(),
    accuracy_m: z.number().min(0).max(100_000).nullable().optional(),
    /** Of a client whose account has none (400 client_phone_required), as in a booking by time. */
    client_phone: z.string().trim().max(32).nullable().optional(),
}).strict();

/**
 * The client of a ticket added by the reception or the master: an account, or a name and phone, or nobody.
 * An account goes with the confirmed phone or e-mail it was found by (or it booked here before):
 * 20261214090000 answers WALK_IN_CLIENT_UNKNOWN otherwise.
 */
const deskClient = {
    client_id: uuidSchema.nullable().optional(),
    client_name: z.string().trim().max(100).nullable().optional(),
    client_phone: z.string().trim().max(32).nullable().optional(),
    client_email: z.string().trim().max(254).email().nullable().optional(),
};

/** POST /api/dashboard/queue: the reception adds a ticket. */
export const receptionQueueAddSchema = z.object({
    branch_id: uuidSchema,
    staff_id: uuidSchema.nullable(),
    service_ids: serviceIds,
    ...deskClient,
}).strict();

/** POST /api/administrator/queue: the same without an account: an administrator does not search the client list. */
export const administratorQueueAddSchema = receptionQueueAddSchema.omit({ client_id: true, client_email: true });

/** POST /api/staff/queue: the master adds a ticket to their own queue (branch: the master's, or given). */
export const staffQueueAddSchema = z.object({
    branch_id: uuidSchema.optional(),
    service_ids: serviceIds,
    ...deskClient,
}).strict();

/** POST /api/staff/queue/take: «Принять клиента». Without `confirmed` the server first says what the master should know. */
export const staffQueueTakeSchema = z.object({
    service_ids: serviceIds,
    client_name: deskClient.client_name,
    client_phone: deskClient.client_phone,
    confirmed: z.boolean().optional(),
}).strict();

/** POST /api/visit/claim: the key of the QR the master has shown. */
export const visitClaimSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();

/** GET /api/dashboard/queue: the reception screen of one branch. */
export const receptionQueueQuerySchema = z.object({ branch_id: uuidSchema }).strict();

export type QueuePreviewQuery = z.infer<typeof queuePreviewQuerySchema>;
export type QueueJoinBody = z.infer<typeof queueJoinSchema>;
export type ReceptionQueueAddBody = z.infer<typeof receptionQueueAddSchema>;
export type StaffQueueAddBody = z.infer<typeof staffQueueAddSchema>;
