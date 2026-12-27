'use client';

import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';

const ROUTE = '/api/public/assistant/voice';
/** The server takes a minute. */
const MAX_MS = 55_000;
/** What the browser can record: Chrome and Android, Safari, Firefox. */
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

let status: Promise<boolean> | null = null;
/** Asked once per page load; any failure reads as «no microphone here». */
function voiceEnabled(): Promise<boolean> {
    status ??= fetch(ROUTE, { credentials: 'omit' })
        .then(async (response) => response.ok && ((await response.json()) as { enabled?: boolean }).enabled === true)
        .catch(() => { status = null; return false; });
    return status;
}

/**
 * The microphone of the booking chats (docs/assistant/ASSISTANT.md, «Голосовые сообщения»): a press records, another one
 * stops, and the words go into the text field for the visitor to read, correct and send. Renders nothing where voice is
 * off or the browser cannot record.
 */
export function VoiceButton({ onText, onNote, disabled = false, plain = false }: {
    onText: (text: string) => void;
    /** A hint or a problem to show by the field; '' clears it. */
    onNote: (note: string) => void;
    disabled?: boolean;
    /** Without the look of a button: the search field of the home page gives it its own. */
    plain?: boolean;
}) {
    const { t } = useLanguage();
    const [state, setState] = useState<'off' | 'ready' | 'starting' | 'recording' | 'busy'>('off');
    const recorder = useRef<MediaRecorder | null>(null);
    const alive = useRef(true);
    const abort = useRef<AbortController | null>(null);

    useEffect(() => {
        alive.current = true;
        const able = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
        if (able) void voiceEnabled().then((enabled) => { if (enabled && alive.current) setState('ready'); });
        return () => {
            alive.current = false;
            abort.current?.abort();
            if (recorder.current?.state === 'recording') recorder.current.stop();
        };
    }, []);

    const send = async (audio: Blob) => {
        setState('busy');
        onNote(t('clientChat.voice.busy'));
        abort.current = new AbortController();
        try {
            const response = await fetch(ROUTE, {
                method: 'POST', credentials: 'omit', headers: { 'Content-Type': audio.type }, body: audio, signal: abort.current.signal,
            });
            const json = (await response.json().catch(() => null)) as { text?: string; message?: string } | null;
            if (!alive.current) return;
            if (response.ok && json?.text) {
                onNote('');
                onText(json.text);
            } else {
                onNote(json?.message || t('clientChat.voice.failed'));
            }
        } catch {
            if (alive.current) onNote(t('clientChat.voice.failed'));
        } finally {
            if (alive.current) setState('ready');
        }
    };

    const start = async () => {
        setState('starting');
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
            if (alive.current) {
                setState('ready');
                onNote(t('clientChat.voice.denied'));
            }
            return;
        }
        const release = () => stream.getTracks().forEach((track) => track.stop());
        if (!alive.current) return release();
        try {
            const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
            const item = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
            const parts: Blob[] = [];
            const timer = setTimeout(() => { if (item.state === 'recording') item.stop(); }, MAX_MS);
            item.ondataavailable = (event) => { if (event.data.size > 0) parts.push(event.data); };
            item.onstop = () => {
                clearTimeout(timer);
                release();
                recorder.current = null;
                if (alive.current) void send(new Blob(parts, { type: (item.mimeType || mimeType || 'audio/webm').split(';')[0] }));
            };
            recorder.current = item;
            item.start();
            setState('recording');
            onNote(t('clientChat.voice.hint'));
        } catch {
            release();
            setState('ready');
            onNote(t('clientChat.voice.failed'));
        }
    };

    if (state === 'off') return null;
    const recording = state === 'recording';
    const label = t(recording ? 'clientChat.voice.stop' : 'clientChat.voice.start');
    const control = {
        type: 'button',
        onClick: () => (recording ? recorder.current?.stop() : void start()),
        disabled: state === 'busy' || state === 'starting' || (disabled && !recording),
        'aria-label': label,
        title: label,
        'aria-pressed': recording,
        'data-testid': 'voice-button',
    } as const;
    const picture = recording ? <Square aria-hidden="true" className="h-5 w-5" strokeWidth={1.7} /> : <Mic aria-hidden="true" className="h-5 w-5" strokeWidth={1.7} />;
    return plain ? <button {...control}>{picture}</button> : <Button {...control} variant={recording ? 'primary' : 'outline'}>{picture}</Button>;
}

/** The words after what is already typed, within the field's limit. */
export const withVoice = (typed: string, spoken: string, max: number) => `${typed.trim()} ${spoken}`.trim().slice(0, max);
