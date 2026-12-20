import { withLocaleHeader } from '../i18n/locale';
import { apiRequest } from './api';
import { getMobileApiUrl } from './apiUrl';

/*
 * The microphone of the booking chats (docs/assistant/ASSISTANT.md, «Голосовые сообщения»), the website's route:
 * GET says whether voice is on, POST takes the recording as its body and answers with the words.
 */
const ROUTE = '/api/public/assistant/voice';

/** Any failure reads as «no microphone here». */
export async function fetchVoiceEnabled(): Promise<boolean> {
    try {
        return (await apiRequest<{ enabled?: boolean }>(ROUTE, { skipAuth: true }))?.enabled === true;
    } catch {
        return false;
    }
}

/** The server could not turn the recording into words; message: its reason, '' when there is none. */
export class VoiceError extends Error {
    constructor(message = '') {
        super(message);
        this.name = 'VoiceError';
    }
}

/**
 * The recorded file → its text. XMLHttpRequest, not fetch: React Native sends a file as the whole body only from
 * `{ uri }`. No account goes with it: the privacy page says the voice is passed on without one.
 */
export function recogniseVoice(uri: string): { text: Promise<string>; abort: () => void } {
    const xhr = new XMLHttpRequest();
    const text = new Promise<string>((resolve, reject) => {
        xhr.open('POST', `${getMobileApiUrl()}${ROUTE}`);
        const headers = withLocaleHeader({ Accept: 'application/json', 'Content-Type': 'audio/mp4' });
        for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
        xhr.timeout = 60_000;
        xhr.onload = () => {
            let body: { text?: string; message?: string } | null = null;
            try {
                body = JSON.parse(xhr.responseText);
            } catch {
                body = null;
            }
            if (xhr.status >= 200 && xhr.status < 300 && body?.text) resolve(body.text);
            else reject(new VoiceError(body?.message));
        };
        xhr.onerror = () => reject(new VoiceError());
        xhr.ontimeout = () => reject(new VoiceError());
        xhr.onabort = () => reject(new VoiceError());
        xhr.send({ uri } as unknown as Blob);
    });
    return { text, abort: () => xhr.abort() };
}

/** The words after what is already typed, within the field's limit. */
export const withVoice = (typed: string, spoken: string, max: number) => `${typed.trim()} ${spoken}`.trim().slice(0, max);
