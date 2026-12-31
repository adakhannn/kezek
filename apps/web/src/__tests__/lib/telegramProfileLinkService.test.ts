import { openTelegramChat } from '@/lib/notifications/telegramRecipients';
import { transitionProfileLink } from '@/lib/telegramProfileLinkService';

jest.mock('@/lib/notifications/telegramRecipients', () => ({ openTelegramChat: jest.fn() }));
const mockAdmin = { rpc: jest.fn() };
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => mockAdmin }));

const token = 'a'.repeat(32);
const answers = (data: unknown, error: unknown = null) => mockAdmin.rpc.mockResolvedValue({ data, error });
beforeEach(() => jest.clearAllMocks());

test('Telegram connected through the bot: its chat is open, whatever Telegram refused before (B-125)', async () => {
    answers({ status: 'consumed' });
    expect(await transitionProfileLink({ token, action: 'finish', ownerId: 'user-1', telegramId: 7 })).toEqual({ status: 'consumed' });
    expect(openTelegramChat).toHaveBeenCalledWith(mockAdmin, 7);
});

test.each([
    ['the steps before the last one', { action: 'approve', telegramId: 7 }, { status: 'approved' }],
    ['a link that ran out', { action: 'finish', ownerId: 'user-1', telegramId: 7 }, { error: 'expired' }],
    ['a refusal', { action: 'cancel', ownerId: 'user-1' }, { status: 'consumed' }],
] as const)('%s connect nothing', async (_name, params, answer) => {
    answers(answer);
    expect(await transitionProfileLink({ token, ...params })).toEqual(answer);
    expect(openTelegramChat).not.toHaveBeenCalled();
});

test('a failed command connects nothing', async () => {
    answers(null, { message: 'down' });
    await expect(transitionProfileLink({ token, action: 'finish', ownerId: 'user-1', telegramId: 7 })).rejects.toThrow('Telegram profile link transition failed');
    expect(openTelegramChat).not.toHaveBeenCalled();
});
