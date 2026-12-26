import { logError, logWarn } from '@/lib/log';
import { consumeRateLimitBudgets } from '@/lib/rateLimit';

/**
 * Speech to text for the booking chats (docs/assistant/ASSISTANT.md, «Голосовые сообщения»): ElevenLabs Scribe, chosen for
 * Kyrgyz. The audio passes through memory only; neither it nor the text is stored or logged here. Off without the key.
 */
const ENDPOINT = 'https://api.elevenlabs.io/v1/speech-to-text';
const MODEL = 'scribe_v2';
const DAY = 24 * 3_600_000;

export const SPEECH_LIMITS = {
    maxSeconds: 60,
    /** A minute of Opus is about 0.5 MB, of AAC about 1 MB. */
    maxBytes: 2 * 1024 * 1024,
    /** Kelchi pays (about $0.2 an hour of speech): recordings of one person and of everybody in 24 hours. */
    perPersonPerDay: 30,
    perDay: 500,
    timeoutMs: 25_000,
} as const;

const apiKey = () => process.env.ELEVENLABS_API_KEY?.trim() ?? '';
export const speechReady = (): boolean => apiKey().length > 0;

/** Charged right before the paid call; false = a limit is reached or cannot be read. `person` is a hash, never an id. */
export async function reserveSpeech(person: string): Promise<boolean> {
    const results = await consumeRateLimitBudgets([
        { key: `speech:person:${person}`, maxRequests: SPEECH_LIMITS.perPersonPerDay, windowMs: DAY },
        { key: 'speech:all', maxRequests: SPEECH_LIMITS.perDay, windowMs: DAY },
    ]);
    if (results[1]?.success === false && !results[1].unavailable) logWarn('Speech', 'The daily ceiling of voice messages is reached');
    return results.every((result) => result.success);
}

type Recognised = { text: string; language: string };

async function ask(audio: Blob, language: string | null): Promise<Recognised> {
    const form = new FormData();
    form.set('model_id', MODEL);
    form.set('tag_audio_events', 'false');
    if (language) form.set('language_code', language);
    form.set('file', audio, 'voice');
    const response = await fetch(ENDPOINT, {
        method: 'POST', headers: { 'xi-api-key': apiKey() }, body: form, signal: AbortSignal.timeout(SPEECH_LIMITS.timeoutMs),
    });
    if (!response.ok) throw Object.assign(new Error('speech_failed'), { status: response.status });
    const json = await response.json() as { text?: unknown; language_code?: unknown };
    return {
        text: typeof json.text === 'string' ? json.text.replace(/\s+/g, ' ').trim() : '',
        language: typeof json.language_code === 'string' ? json.language_code.toLowerCase() : '',
    };
}

/** The languages of Kelchi, in the two- and three-letter codes the service may answer with. */
const OURS = ['ru', 'rus', 'ky', 'kir', 'en', 'eng'];

/** '' = nothing was said; null = the service failed. */
export async function speechToText(audio: Blob): Promise<string | null> {
    try {
        const heard = await ask(audio, null);
        // Short Kyrgyz speech is easily taken for a neighbouring language (Kazakh, Uzbek): ask again as Kyrgyz.
        if (!heard.text || OURS.includes(heard.language)) return heard.text;
        return (await ask(audio, 'kir')).text || heard.text;
    } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        logError('Speech', 'Speech was not recognised', { name: error instanceof Error ? error.name : typeof error, status: typeof status === 'number' ? status : null });
        return null;
    }
}
