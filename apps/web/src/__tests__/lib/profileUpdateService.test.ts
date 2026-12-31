import {
  updateProfileSettings,
  type ProfileUpdateSupabaseLike,
} from '@/lib/profileUpdateService';

describe('profileUpdateService', () => {
  function createSupabase() {
    return {
      auth: {
        getUser: jest.fn(),
        updateUser: jest.fn(),
      },
      from: jest.fn(),
      rpc: jest.fn(),
    } as unknown as jest.Mocked<ProfileUpdateSupabaseLike>;
  }

  test('rejects anonymous user', async () => {
    const supabase = createSupabase();
    supabase.auth.getUser.mockResolvedValue({
      data: { user: null },
    });

    const result = await updateProfileSettings({
      supabase,
      body: { full_name: 'Test User' },
    });

    expect(result).toEqual({
      ok: false,
      error: 'auth',
      message: 'Не авторизован',
      status: 401,
    });
  });

  test('keeps whatsapp verification when contact phone changes', async () => {
    const supabase = createSupabase();
    supabase.auth.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-id',
          user_metadata: {},
        },
      },
    });
    supabase.from
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({
          data: { whatsapp_phone: '+996555123456', whatsapp_verified: true },
          error: null,
        }),
      })
      .mockReturnValueOnce({
        upsert: jest.fn().mockResolvedValue({
          error: null,
        }),
      });
    supabase.auth.updateUser.mockResolvedValue({
      error: null,
    });

    const result = await updateProfileSettings({
      supabase,
      body: {
        phone: '+996555999999',
      },
    });

    expect(result).toEqual({
      ok: true,
      data: undefined,
    });
  });

  test('never trusts user-editable metadata for identity columns', async () => {
    const supabase = createSupabase();
    const upsert = jest.fn().mockResolvedValue({ error: null });
    supabase.auth.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-id',
          user_metadata: { telegram_id: 123456789 },
        },
      },
    });
    supabase.from
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({
          data: { whatsapp_phone: null, whatsapp_verified: false },
          error: null,
        }),
      })
      .mockReturnValueOnce({
        upsert,
      });
    supabase.auth.updateUser.mockResolvedValue({
      error: null,
    });

    await updateProfileSettings({
      supabase,
      body: { full_name: 'Updated Name' },
    });

    const written = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(written).not.toHaveProperty('telegram_id');
    expect(written).not.toHaveProperty('telegram_verified');
    expect(written).not.toHaveProperty('whatsapp_verified');
  });

  test('a profile that could not be read is not «nothing connected»: the person is told, nothing is written', async () => {
    const supabase = createSupabase();
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-id', user_metadata: {} } } });
    supabase.from.mockReturnValueOnce({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: { message: 'canceling statement due to statement timeout' } }),
    });

    expect(await updateProfileSettings({ supabase, body: { full_name: 'Test User', notify_telegram: false } })).toEqual({
      ok: false, error: 'validation', message: 'Не удалось обновить профиль', status: 400,
    });
    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['nothing is connected: the switches are left alone, so a messenger connected later is not silent (B-126)', {}, { notify_whatsapp: true, notify_telegram: false }, {}],
    ['a connected messenger keeps the choice of the person', { telegram_id: 7, telegram_verified: true, whatsapp_phone: '+996555123456', whatsapp_verified: true },
      { notify_whatsapp: false, notify_telegram: false }, { notify_whatsapp: false, notify_telegram: false }],
    ['and stays as it is when the request does not name it: the page may be older than the last turn (B-125)',
      { telegram_id: 7, telegram_verified: true, whatsapp_phone: '+996555123456', whatsapp_verified: true }, {}, {}],
    ['a number that is not confirmed is not a connected one', { telegram_id: 7, telegram_verified: false, whatsapp_phone: '+996555123456', whatsapp_verified: false },
      { notify_whatsapp: true, notify_telegram: true }, {}],
  ])('%s', async (_name, connected, sent, saved) => {
    const supabase = createSupabase();
    const upsert = jest.fn().mockResolvedValue({ error: null });
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-id', user_metadata: {} } } });
    supabase.auth.updateUser.mockResolvedValue({ error: null });
    supabase.from
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({ data: { whatsapp_phone: null, whatsapp_verified: false, telegram_id: null, telegram_verified: false, ...connected }, error: null }),
      })
      .mockReturnValueOnce({ upsert });

    await updateProfileSettings({ supabase, body: { full_name: 'Test User', ...sent } });

    const written = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.fromEntries(Object.entries(written).filter(([key]) => key === 'notify_whatsapp' || key === 'notify_telegram'))).toEqual(saved);
  });

  test('updates selected notification emails through the database invariant', async () => {
    const supabase = createSupabase();
    supabase.auth.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-id',
          user_metadata: {},
        },
      },
    });
    supabase.from
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({
          data: {
            whatsapp_phone: null,
            whatsapp_verified: false,
            telegram_id: null,
            telegram_verified: false,
          },
          error: null,
        }),
      })
      .mockReturnValueOnce({
        upsert: jest.fn().mockResolvedValue({ error: null }),
      });
    supabase.rpc.mockResolvedValue({ error: null });
    supabase.auth.updateUser.mockResolvedValue({ error: null });

    const result = await updateProfileSettings({
      supabase,
      body: {
        notify_email: true,
        notification_emails: ['google@example.com', 'yandex@example.com'],
      },
    });

    expect(result.ok).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith(
      'set_my_notification_email_preferences',
      {
        target_enabled: true,
        target_emails: ['google@example.com', 'yandex@example.com'],
      },
    );
  });
});
