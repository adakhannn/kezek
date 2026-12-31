/** What the page of a place knows about its chat block before anybody asks (docs/assistant/ASSISTANT.md §v3, B-128). */
import { readClientAssistantStatus } from '@/lib/assistant/clientAssistantQuotaService';
import { readPlaceChatEntry } from '@/lib/assistant/placeChatEntry';
import { logWarn } from '@/lib/log';
import { readTelegramBusinessUrls } from '@/lib/telegramAssistant/settings';
import { readWhatsAppSalonUrls } from '@/lib/whatsappAssistant/settings';

let mockGate = true;
const mockAdmin = { rpc: jest.fn() };
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/assistant/clientAssistantConfig', () => ({ clientAssistantEnabled: () => mockGate }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => mockAdmin) }));
jest.mock('@/lib/assistant/clientAssistantQuotaService', () => ({ readClientAssistantStatus: jest.fn() }));
jest.mock('@/lib/whatsappAssistant/settings', () => ({ readWhatsAppSalonUrls: jest.fn() }));
jest.mock('@/lib/telegramAssistant/settings', () => ({ readTelegramBusinessUrls: jest.fn() }));

const PLACE = { id: 'biz-1', name: 'Салон' };
const LINKS = { ru: 'https://t.me/bot?start=ru', ky: 'https://t.me/bot?start=ky', en: 'https://t.me/bot?start=en' };
const status = jest.mocked(readClientAssistantStatus);
const whatsapp = jest.mocked(readWhatsAppSalonUrls);
const telegram = jest.mocked(readTelegramBusinessUrls);

beforeEach(() => {
    jest.clearAllMocks();
    mockGate = true;
    status.mockResolvedValue({ enabled: true, available: true, guest: true });
    whatsapp.mockResolvedValue(null);
    telegram.mockResolvedValue(LINKS);
});

test('the chat, whether guests may write, and the links in every language', async () => {
    expect(await readPlaceChatEntry(PLACE)).toEqual({ chat: true, guests: true, whatsapp: null, telegram: LINKS });
    expect(status).toHaveBeenCalledWith(mockAdmin, 'biz-1');
    expect(whatsapp).toHaveBeenCalledWith(mockAdmin, 'biz-1', 'Салон');
    expect(telegram).toHaveBeenCalledWith(mockAdmin, 'biz-1', 'Салон');
});

test('out of messages: only the messengers that still answer; nobody is told to write in the chat', async () => {
    status.mockResolvedValue({ enabled: true, available: false, guest: true });
    expect(await readPlaceChatEntry(PLACE)).toEqual({ chat: false, guests: false, whatsapp: null, telegram: LINKS });
    telegram.mockResolvedValue(null);
    expect(await readPlaceChatEntry(PLACE)).toBeNull();
});

test('the deployment has no chat: nothing is asked', async () => {
    mockGate = false;
    expect(await readPlaceChatEntry(PLACE)).toBeNull();
    expect(status).not.toHaveBeenCalled();
});

test('what could not be read never takes the page down', async () => {
    status.mockResolvedValue(null);
    telegram.mockRejectedValue(new Error('offline'));
    expect(await readPlaceChatEntry(PLACE)).toBeNull();
    expect(logWarn).toHaveBeenCalledTimes(1);
});
