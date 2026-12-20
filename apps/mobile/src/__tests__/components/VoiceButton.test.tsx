import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { requestRecordingPermissionsAsync } from 'expo-audio';

import { VoiceButton } from '../../components/assistant/VoiceButton';
import { fetchVoiceEnabled, recogniseVoice, VoiceError, withVoice } from '../../lib/voiceMessages';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/voiceMessages', () => ({
    ...jest.requireActual('../../lib/voiceMessages'), fetchVoiceEnabled: jest.fn(), recogniseVoice: jest.fn(),
}));
const enabled = fetchVoiceEnabled as jest.Mock;
const recognise = recogniseVoice as jest.Mock;
const permission = requestRecordingPermissionsAsync as jest.Mock;
const onText = jest.fn();
const onNote = jest.fn();
const abort = jest.fn();

const show = () => render(
    <QueryClientProvider client={createTestQueryClient()}><VoiceButton onText={onText} onNote={onNote} /></QueryClientProvider>,
);
beforeEach(() => {
    jest.clearAllMocks();
    enabled.mockResolvedValue(true);
    permission.mockResolvedValue({ granted: true });
});
const record = async () => {
    fireEvent.press(await screen.findByTestId('voice-button'));
    await waitFor(() => expect(screen.getByLabelText('Остановить запись')).toBeTruthy());
};

test('nothing is shown while voice is off', async () => {
    enabled.mockResolvedValue(false);
    show();
    await act(async () => undefined);
    expect(enabled).toHaveBeenCalled();
    expect(screen.queryByTestId('voice-button')).toBeNull();
});

test('a press records, another one gives the words to the field', async () => {
    recognise.mockReturnValue({ text: Promise.resolve('стрижка завтра'), abort });
    show();
    await record();
    fireEvent.press(screen.getByTestId('voice-button'));
    await waitFor(() => expect(onText).toHaveBeenCalledWith('стрижка завтра'));
    expect(recognise).toHaveBeenCalledWith('file:///voice.m4a');
    expect(onNote).toHaveBeenLastCalledWith('');
    await waitFor(() => expect(screen.getByLabelText('Сказать голосом')).toBeTruthy());
});

test('a refusal of the microphone and the server\'s reason are said in words', async () => {
    permission.mockResolvedValueOnce({ granted: false });
    show();
    fireEvent.press(await screen.findByTestId('voice-button'));
    await waitFor(() => expect(onNote).toHaveBeenCalledWith(expect.stringContaining('Нет доступа к микрофону')));
    recognise.mockImplementation(() => ({ text: Promise.reject(new VoiceError('Не расслышали')), abort }));
    await record();
    fireEvent.press(screen.getByTestId('voice-button'));
    await waitFor(() => expect(onNote).toHaveBeenLastCalledWith('Не расслышали'));
    expect(onText).not.toHaveBeenCalled();
});

test('leaving the chat drops the recording on its way', async () => {
    recognise.mockReturnValue({ text: new Promise(() => undefined), abort });
    const { unmount } = show();
    await record();
    fireEvent.press(screen.getByTestId('voice-button'));
    await waitFor(() => expect(recognise).toHaveBeenCalled());
    unmount();
    expect(abort).toHaveBeenCalled();
});

test('the words go after what is typed, within the limit', () => {
    expect(withVoice('стрижка ', 'завтра', 100)).toBe('стрижка завтра');
    expect(withVoice('', 'завтра', 3)).toBe('зав');
});

test('on Home the button says «Сказать голосом» in words, and «Остановить запись» while recording (audit U10)', async () => {
    render(
        <QueryClientProvider client={createTestQueryClient()}><VoiceButton onText={onText} onNote={onNote} labelled /></QueryClientProvider>,
    );
    expect(await screen.findByText('Сказать голосом')).toBeTruthy();
    fireEvent.press(screen.getByTestId('voice-button'));
    await waitFor(() => expect(screen.getByText('Остановить запись')).toBeTruthy());
});

test('elsewhere the button stays an icon with a spoken label', async () => {
    show();
    expect(await screen.findByLabelText('Сказать голосом')).toBeTruthy();
    expect(screen.queryByTestId('voice-button-label')).toBeNull();
});
