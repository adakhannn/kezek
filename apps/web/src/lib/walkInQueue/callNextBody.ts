import { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverQueueRu } from '@/app/_components/i18n/dictionaries/serverQueue.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { uuidSchema } from '@/lib/validation/schemas';

const callNextSchema = z.object({ finish_id: uuidSchema.nullable().optional(), entry_id: uuidSchema.nullable().optional() }).strict();

export type CallNext = { finishId: string | null; expectedId: string | null };

/**
 * The optional body of «Позвать следующего»: what the screen showed. `finish_id` is the visit with the master, it ends first («Готово,
 * следующий»); `entry_id` is the person the button named. Apps of before the change send nothing.
 */
export async function readCallNextBody(req: Request): Promise<CallNext | NextResponse> {
    const text = await req.text();
    let body: unknown = {};
    if (text.trim()) {
        try { body = JSON.parse(text); } catch { body = null; }
    }
    const parsed = callNextSchema.safeParse(body);
    if (!parsed.success) return createErrorResponse('validation', serverQueueRu['server.queue.invalidRequest'], undefined, 400);
    return { finishId: parsed.data.finish_id ?? null, expectedId: parsed.data.entry_id ?? null };
}
