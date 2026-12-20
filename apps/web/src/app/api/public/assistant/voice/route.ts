import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runVoiceHttp, runVoiceStatusHttp } from '@/lib/speech/voiceHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Whether the booking chats can take a voice message (docs/assistant/ASSISTANT.md, «Голосовые сообщения»). */
export async function GET() {
    return withErrorHandler('AssistantVoiceStatus', async () => runVoiceStatusHttp());
}

/** A recording → its text, for the visitor to read and send. The limits are in the service. */
export async function POST(req: Request) {
    return withErrorHandler('AssistantVoice', async () => runVoiceHttp(req));
}
