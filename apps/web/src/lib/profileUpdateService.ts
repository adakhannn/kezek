import { reportDatabaseError } from '@/lib/apiErrorHandler';
import type { DbClient, DbInsert } from '@/lib/supabaseTypes';

export type ProfileUpdateBody = {
  full_name?: string | null;
  phone?: string | null;
  notify_email?: boolean;
  notify_sms?: boolean;
  notify_whatsapp?: boolean;
  notify_telegram?: boolean;
  notification_emails?: string[];
};

export type ProfileUpdateSupabaseLike = Pick<DbClient, 'auth' | 'from' | 'rpc'>;

export type ProfileUpdateResult =
  | { ok: true; data: undefined }
  | {
      ok: false;
      error: 'auth' | 'validation';
      message: string;
      status: number;
    };

export async function updateProfileSettings(params: {
  supabase: ProfileUpdateSupabaseLike;
  body: ProfileUpdateBody;
  /** Overrides the default auth.updateUser metadata mirror (bearer sessions). */
  updateFullNameMetadata?: (fullName: string | null) => Promise<void>;
}): Promise<ProfileUpdateResult> {
  const {
    data: { user },
  } = await params.supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      error: 'auth',
      message: 'Не авторизован',
      status: 401,
    };
  }

  const full_name = params.body.full_name?.trim() || null;
  const phone = params.body.phone?.trim() || null;
  const notify_email = params.body.notify_email ?? true;
  const notify_sms = params.body.notify_sms ?? true;

  const { data: currentProfile, error: readError } = await params.supabase
    .from('profiles')
    .select('whatsapp_phone, whatsapp_verified, telegram_id, telegram_verified')
    .eq('id', user.id)
    .maybeSingle<{
      whatsapp_phone: string | null;
      whatsapp_verified: boolean | null;
      telegram_id: number | null;
      telegram_verified: boolean | null;
    }>();

  // Unread is not "nothing is connected": the switches would be left out and the person told that they are saved.
  if (readError) {
    return {
      ok: false,
      error: 'validation',
      message: reportDatabaseError('ProfileUpdate', readError, 'Не удалось обновить профиль'),
      status: 400,
    };
  }

  const whatsappConnected = !!currentProfile?.whatsapp_phone && !!currentProfile?.whatsapp_verified;
  const telegramConnected = !!currentProfile?.telegram_id && !!currentProfile?.telegram_verified;

  // Identity columns (whatsapp_phone/whatsapp_verified, telegram_id/telegram_verified, ...)
  // are written only by provider verification flows with a privileged client.
  // user_metadata is editable by the user and must never be trusted as proof.
  const upsertData: DbInsert<'profiles'> = {
    id: user.id,
    full_name,
    phone,
    notify_email,
    notify_sms,
    // Two switches are left alone: of a messenger that is not connected (saved as "off", it kept the messenger silent after the person connected it,
    // B-126), and one the request does not name (the page may be older than the last turn of it, B-125).
    ...(whatsappConnected && params.body.notify_whatsapp != null ? { notify_whatsapp: params.body.notify_whatsapp } : {}),
    ...(telegramConnected && params.body.notify_telegram != null ? { notify_telegram: params.body.notify_telegram } : {}),
  };

  const { error: profileError } = await params.supabase.from('profiles').upsert(upsertData, { onConflict: 'id' });

  if (profileError) {
    return {
      ok: false,
      error: 'validation',
      message: reportDatabaseError('ProfileUpdate', profileError, 'Не удалось обновить профиль'),
      status: 400,
    };
  }

  if (params.body.notification_emails) {
    const { error: notificationEmailError } = await params.supabase.rpc(
      'set_my_notification_email_preferences',
      {
        target_enabled: notify_email,
        target_emails: params.body.notification_emails,
      },
    );
    if (notificationEmailError) {
      return {
        ok: false,
        error: 'validation',
        message: reportDatabaseError('ProfileUpdate', notificationEmailError, 'Не удалось обновить профиль'),
        status: 400,
      };
    }
  }

  if (params.updateFullNameMetadata) {
    await params.updateFullNameMetadata(full_name || null);
  } else {
    const previousMetadata = (user.user_metadata ?? {}) as Record<string, unknown>;
    await params.supabase.auth.updateUser({
      data: { ...previousMetadata, full_name: full_name || null },
    });
  }

  return {
    ok: true,
    data: undefined,
  };
}
