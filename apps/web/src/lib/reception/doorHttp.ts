import 'server-only';

import { z } from 'zod';

import { doorRoute } from './access';
import { hashDoorCode, hashKey, newDoorCode, newDoorNumber, readPage } from './device';
import type { DoorAnswer, DoorCode } from './doorTypes';
import { refusal } from './refusals';

import { createSuccessResponse } from '@/lib/apiErrorHandler';
import { nullableArg } from '@/lib/supabaseTypes';
import { uuidSchema } from '@/lib/validation/schemas';

/** `code`: a new one, please. `showing`: the screen the page shows now, null: the QR. `active`: somebody has touched it since the last question. */
const doorSchema = z.object({ code: z.boolean(), showing: uuidSchema.nullable(), active: z.boolean() }).strict();

/**
 * POST /api/reception/door: «has anybody opened me?», and a new code for the QR when it is time. The code is known to the tablet and to the phones that have read it;
 * the database keeps a keyed hash. Asking for a code makes this page the door of the tablet: another window hears that it has moved.
 */
export const runDeskDoor = (req: Request) => doorRoute(req, 'ReceptionDoor', '/api/reception/door', async ({ admin, keyHash, secret }) => {
    const page = readPage(req);
    const body = doorSchema.safeParse(await req.json().catch(() => null));
    if (!page || !body.success) return refusal({ message: 'DESK_COMMAND' });
    let shown: DoorCode | null = null;
    if (body.data.code) {
        shown = { code: newDoorCode(), number: newDoorNumber() };
        const { error } = await admin.rpc('desk_door_code', { p_key_hash: keyHash, p_page_hash: hashKey(page), p_code_hash: hashDoorCode(shown.code, secret), p_number: shown.number });
        if (error) return refusal(error);
    }
    const { data, error } = await admin.rpc('desk_door', { p_key_hash: keyHash, p_page_hash: hashKey(page), p_showing: nullableArg(body.data.showing), p_active: body.data.active });
    if (error) return refusal(error);
    const door = data as unknown as DoorAnswer;
    return createSuccessResponse<DoorAnswer>(door.moved ? { moved: true } : { ...door, code: shown });
});
