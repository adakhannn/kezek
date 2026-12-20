/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { VoiceButton, withVoice } from '@/components/VoiceButton';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));

const stopTrack = jest.fn();
const getUserMedia = jest.fn();
class Recorder {
    static isTypeSupported = () => true;
    state = 'inactive';
    mimeType = 'audio/webm;codecs=opus';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['x']) }); this.onstop?.(); }
}
const fetchMock = jest.fn();

test('records, sends and gives the words; the microphone is released; a refusal is explained', async () => {
    global.fetch = fetchMock as unknown as typeof fetch;
    Object.assign(global, { MediaRecorder: Recorder });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ enabled: true }) });
    const onText = jest.fn();
    const onNote = jest.fn();
    render(<VoiceButton onText={onText} onNote={onNote} />);
    const button = await screen.findByTestId('voice-button');
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ text: 'стрижка завтра' }) });
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(onText).toHaveBeenCalledWith('стрижка завтра'));
    expect(stopTrack).toHaveBeenCalled();
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ 'Content-Type': 'audio/webm' });
    getUserMedia.mockRejectedValueOnce(new Error('denied'));
    await act(async () => { fireEvent.click(button); });
    expect(onNote).toHaveBeenLastCalledWith('clientChat.voice.denied');
});

test('the words go after what is typed, within the limit', () => {
    expect(withVoice('Завтра ', 'в десять', 100)).toBe('Завтра в десять');
    expect(withVoice('', 'в десять', 4)).toBe('в де');
});
