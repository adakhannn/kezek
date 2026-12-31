import { databaseErrorMessage } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { openTelegramChat } from '@/lib/notifications/telegramRecipients';
import type { DbClient } from '@/lib/supabaseTypes';
import type { TelegramAuthData } from '@/lib/telegram/verify';
import { normalizeTelegramData, verifyTelegramAuthOnce } from '@/lib/telegram/verify';
import { telegramAuthFailure } from '@/lib/telegram/verifyFailure';

export type TelegramLinkSupabaseLike = Pick<DbClient, 'from' | 'auth'>;

export type TelegramLinkUser = {
  id: string;
  user_metadata?: Record<string, unknown> | null;
};

export type TelegramLinkResult =
  | { ok: true; data: { message: string } }
  | {
      ok: false;
      error: 'validation' | 'auth' | 'conflict' | 'service_unavailable' | 'internal';
      message: string;
      status: number;
      details?: Record<string, unknown>;
    };

export async function linkTelegramAccount(params: {
  admin: TelegramLinkSupabaseLike;
  user: TelegramLinkUser;
  body: TelegramAuthData;
}): Promise<TelegramLinkResult> {
  const { admin, user, body } = params;

  const check = await verifyTelegramAuthOnce('link', body);
  if (!check.ok) {
    return telegramAuthFailure(check.code, 'Не удалось привязать Telegram');
  }

  const normalized = normalizeTelegramData(body);

  const { data: existingProfile } = await admin
    .from('profiles')
    .select('id, telegram_id')
    .eq('telegram_id', normalized.telegram_id)
    .maybeSingle();

  if (existingProfile && existingProfile.id !== user.id) {
    return {
      ok: false,
      error: 'conflict',
      message: 'Этот Telegram аккаунт уже привязан к другому пользователю',
      details: { code: 'already_linked' },
      status: 400,
    };
  }

  const { error: profileUpdateError } = await admin
    .from('profiles')
    .update({
      telegram_id: normalized.telegram_id,
      telegram_username: normalized.telegram_username,
      telegram_photo_url: normalized.telegram_photo_url,
      telegram_verified: true,
    })
    .eq('id', user.id);

  if (profileUpdateError) {
    logError('TelegramLink', 'Profile update error', profileUpdateError);
    return {
      ok: false,
      error: 'internal',
      message: databaseErrorMessage(profileUpdateError, 'Не удалось привязать Telegram'),
      details: { code: 'update_error' },
      status: 500,
    };
  }

  // The switch may still be off because Telegram refused a message to the account that was here before (B-125).
  await openTelegramChat(admin as DbClient, normalized.telegram_id);

  const prevMeta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const { error: metaError } = await admin.auth.admin.updateUserById(user.id, {
    user_metadata: {
      ...prevMeta,
      telegram_id: normalized.telegram_id,
      telegram_username: normalized.telegram_username,
    },
  });

  if (metaError) {
    logError('TelegramLink', 'Metadata update error', metaError);
  }

  return {
    ok: true,
    data: { message: 'Telegram успешно привязан' },
  };
}
