import { createHash } from 'node:crypto';

import type { NextResponse } from 'next/server';

import { SPEECH_LIMITS, reserveSpeech, speechReady, speechToText } from './speechToText';

import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { CLIENT_ASSISTANT_LIMITS, clientAssistantEnabled } from '@/lib/assistant/clientAssistantConfig';
import { serverClientAssistantRu as M } from '@/lib/assistant/clientAssistantMessages';
import { checkRateLimit, getTrustedRateLimitIdentifier } from '@/lib/rateLimit';

/**
 * The microphone of the booking chats on the site and in the app:
 *   GET  /api/public/assistant/voice  {enabled};
 *   POST /api/public/assistant/voice  the recording as the body → {text}. The visitor reads the text and sends it themselves.
 */
export const VOICE_ROUTE = '/api/public/assistant/voice';

const TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/mpeg'];
const ready = () => clientAssistantEnabled() && speechReady();
const unavailable = () => featureDisabledResponse(M['server.clientAssistant.voiceUnavailable'], 'voice_unavailable');

export function runVoiceStatusHttp(): NextResponse {
    const response = createSuccessResponse(undefined, { enabled: ready() });
    response.headers.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    return response;
}

/** The body up to the limit; null = longer (the declared length is not trusted). */
async function readAudio(req: Request): Promise<Uint8Array<ArrayBuffer> | null> {
    if (Number(req.headers.get('content-length')) > SPEECH_LIMITS.maxBytes) return null;
    const reader = req.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > SPEECH_LIMITS.maxBytes) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) { all.set(chunk, at); at += chunk.byteLength; }
    return all;
}

export async function runVoiceHttp(req: Request): Promise<NextResponse> {
    if (!ready()) return unavailable();
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!TYPES.includes(type)) return createErrorResponse('validation', M['server.clientAssistant.invalidRequest'], undefined, 400);
    const minute = await checkRateLimit(req, { keyPrefix: 'minute', maxRequests: 6, windowMs: 60_000 }, VOICE_ROUTE);
    if (minute.unavailable) return unavailable();
    if (!minute.success) return createErrorResponse('client_assistant_rate_limited', M['server.clientAssistant.voiceRateLimited'], { retryAfter: minute.retryAfter ?? 60 }, 429);
    const audio = await readAudio(req);
    if (!audio) return createErrorResponse('validation', M['server.clientAssistant.voiceTooLong'], undefined, 413);
    if (audio.byteLength === 0) return createErrorResponse('validation', M['server.clientAssistant.voiceNotHeard'], undefined, 400);
    const address = getTrustedRateLimitIdentifier(req);
    if (!address || !await reserveSpeech(createHash('sha256').update(address).digest('hex'))) return unavailable();
    const text = await speechToText(new Blob([audio], { type }));
    if (text === null) return unavailable();
    if (!text) return createErrorResponse('voice_not_heard', M['server.clientAssistant.voiceNotHeard'], undefined, 422);
    return createSuccessResponse(undefined, { text: text.slice(0, CLIENT_ASSISTANT_LIMITS.maxMessageChars) });
}
