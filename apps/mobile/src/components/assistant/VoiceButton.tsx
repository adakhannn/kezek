import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { IOSOutputFormat, AudioQuality, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, type RecordingOptions } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { fetchVoiceEnabled, recogniseVoice } from '../../lib/voiceMessages';
import MotionPressable from '../ui/MotionPressable';

/** The server takes a minute. */
const MAX_MS = 55_000;
/** Speech in one channel: a minute is under 400 KB. */
const RECORDING: RecordingOptions = {
    extension: '.m4a', sampleRate: 44_100, numberOfChannels: 1, bitRate: 48_000,
    android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
    ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM, linearPCMBitDepth: 16, linearPCMIsBigEndian: false, linearPCMIsFloat: false },
    web: {},
};

type Props = {
    onText: (text: string) => void;
    /** A hint or a problem to show by the field; '' clears it. */
    onNote: (note: string) => void;
    disabled?: boolean;
    /** The words «Сказать голосом» / «Остановить запись» next to the icon, not only for screen readers (audit U10). */
    labelled?: boolean;
    /** Inside a field (the search of the home screen): no edge of its own, amber while it records. */
    plain?: boolean;
};

/**
 * The website's VoiceButton: a press records, another one stops, and the words go into the text field for the person to
 * read, correct and send. Renders nothing where voice is off.
 */
export function VoiceButton(props: Props) {
    const enabled = useQuery({ queryKey: ['voice-messages'], queryFn: fetchVoiceEnabled, retry: false, staleTime: 5 * 60_000 });
    return enabled.data === true ? <Microphone {...props} /> : null;
}

function Microphone({ onText, onNote, disabled = false, labelled = false, plain = false }: Props) {
    const { t } = useLanguage();
    const recorder = useAudioRecorder(RECORDING);
    const [state, setState] = useState<'ready' | 'starting' | 'recording' | 'busy'>('ready');
    const alive = useRef(true);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const abort = useRef<(() => void) | null>(null);
    const recording = useRef(false);

    /** Other apps get the sound back. */
    const release = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        recording.current = false;
        void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    };

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            abort.current?.();
            // useAudioRecorder stops and frees the recorder itself.
            if (recording.current) release();
        };
    }, []);

    const stop = async () => {
        if (!recording.current) return;
        release();
        setState('busy');
        onNote(t('clientChat.voice.busy'));
        try {
            await recorder.stop();
            if (!recorder.uri) throw new Error('NO_RECORDING');
            if (!alive.current) return;
            const request = recogniseVoice(recorder.uri);
            abort.current = request.abort;
            const text = await request.text;
            if (!alive.current) return;
            onNote('');
            onText(text);
        } catch (error) {
            if (alive.current) onNote((error instanceof Error && error.name === 'VoiceError' && error.message) || t('clientChat.voice.failed'));
        } finally {
            abort.current = null;
            if (alive.current) setState('ready');
        }
    };

    const start = async () => {
        setState('starting');
        try {
            const { granted } = await requestRecordingPermissionsAsync();
            if (!alive.current) return;
            if (!granted) {
                setState('ready');
                onNote(t('clientChat.voice.denied'));
                return;
            }
            await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
            await recorder.prepareToRecordAsync();
            if (!alive.current) return release();
            recorder.record();
            recording.current = true;
            timer.current = setTimeout(() => void stop(), MAX_MS);
            setState('recording');
            onNote(t('clientChat.voice.hint'));
        } catch {
            release();
            if (!alive.current) return;
            setState('ready');
            onNote(t('clientChat.voice.failed'));
        }
    };

    const on = state === 'recording';
    const off = state === 'busy' || state === 'starting' || (disabled && !on);
    return (
        <MotionPressable
            scale="small"
            onPress={() => void (on ? stop() : start())}
            disabled={off}
            accessibilityRole="button"
            accessibilityLabel={t(on ? 'clientChat.voice.stop' : 'clientChat.voice.start')}
            accessibilityState={{ selected: on, busy: state === 'busy' }}
            style={[styles.button, labelled && styles.labelled, plain && styles.plain, on && (plain ? styles.plainOn : styles.on), off && styles.off]}
            testID="voice-button"
        >
            <Ionicons
                name={on ? 'stop' : 'mic-outline'}
                size={22}
                color={!on ? colors.text.primary : plain ? colors.home.onSign : colors.accent.onFill}
            />
            {labelled ? (
                <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1} testID="voice-button-label">
                    {t(on ? 'clientChat.voice.stop' : 'clientChat.voice.start')}
                </Text>
            ) : null}
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    button: {
        width: 48, height: 48, alignItems: 'center', justifyContent: 'center',
        borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border.light, backgroundColor: colors.surface.card,
    },
    labelled: { width: 'auto', flexDirection: 'row', gap: space.xs, paddingHorizontal: space.md },
    label: { ...typeScale.callout, fontWeight: '600', color: colors.text.primary },
    labelOn: { color: colors.accent.onFill },
    on: { backgroundColor: colors.accent.fill, borderColor: colors.accent.fill },
    plain: { borderWidth: 0, borderRadius: radii.md, backgroundColor: 'transparent' },
    plainOn: { backgroundColor: colors.home.sign },
    off: { opacity: 0.5 },
});
