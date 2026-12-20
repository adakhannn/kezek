import { telegramAssistantText } from './messages';

import type { InboundLease } from '@/lib/bookingChat/store';
import { logWarn } from '@/lib/log';
import { SPEECH_LIMITS, reserveSpeech, speechReady, speechToText } from '@/lib/speech/speechToText';

/**
 * A voice message waits in the inbox as a text with a mark no keyboard types, «\u0001voice:<seconds>:<file_id>»: the queue,
 * its order and its scrubbing are those of any other text. The worker turns it into words before the conversation reads it.
 */
const MARK = '\u0001voice:';
const VOICE = /^\u0001voice:(\d{1,6}):([\w-]{10,250})$/;

/** Null = not a voice message, or voice is not set up: the bot answers as to any other media. */
export function voiceMark(voice: unknown): string | null {
    const value = voice as { file_id?: unknown; duration?: unknown } | null | undefined;
    if (!value || !speechReady()) return null;
    const duration = typeof value.duration === 'number' && value.duration >= 0 ? Math.min(Math.ceil(value.duration), 999_999) : 0;
    const mark = `${MARK}${duration}:${typeof value.file_id === 'string' ? value.file_id : ''}`;
    return VOICE.test(mark) ? mark : null;
}

async function download(fileId: string): Promise<Blob | null> {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    try {
        const info = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_id: fileId }), signal: AbortSignal.timeout(8000),
        });
        const { result } = await info.json() as { result?: { file_path?: string; file_size?: number } };
        if (!result?.file_path || (result.file_size ?? 0) > SPEECH_LIMITS.maxBytes) return null;
        const file = await fetch(`https://api.telegram.org/file/bot${token}/${result.file_path}`, { signal: AbortSignal.timeout(15_000) });
        if (!file.ok) return null;
        const audio = await file.arrayBuffer();
        return audio.byteLength > 0 && audio.byteLength <= SPEECH_LIMITS.maxBytes ? new Blob([audio], { type: 'audio/ogg' }) : null;
    } catch {
        // The address holds the bot token: the error itself is never logged.
        logWarn('TelegramAssistant', 'A voice message was not downloaded');
        return null;
    }
}

export type VoiceResult = { text: string } | { problem: 'voice.tooLong' | 'voice.notHeard' | 'voice.limit' | 'voice.failed' };

/** Null = the message is not a voice one. */
export async function readVoice(lease: InboundLease): Promise<VoiceResult | null> {
    const match = lease.kind === 'text' ? VOICE.exec(lease.message_text ?? '') : null;
    if (!match) return null;
    if (Number(match[1]) > SPEECH_LIMITS.maxSeconds) return { problem: 'voice.tooLong' };
    if (!speechReady()) return { problem: 'voice.failed' };
    if (!await reserveSpeech(lease.phone_hash)) return { problem: 'voice.limit' };
    const audio = await download(match[2]);
    const text = audio ? await speechToText(audio) : null;
    if (text === null) return { problem: 'voice.failed' };
    // A spoken «/start» or a mark of ours is only words.
    const words = text.replace(/[\u0000-\u001f]/g, '').replace(/^\/+/, '').slice(0, 4000).trim();
    return words ? { text: words } : { problem: 'voice.notHeard' };
}

/** What was understood stands before the answer: the client sees a mistake at once. */
export const heardLine = (locale: Parameters<typeof telegramAssistantText>[0], text: string) =>
    telegramAssistantText(locale, 'voice.heard', { text: text.length > 300 ? `${text.slice(0, 299)}…` : text });
