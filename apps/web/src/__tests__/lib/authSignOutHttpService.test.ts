jest.mock('@/lib/supabaseHelpers', () => ({
  createSupabaseClients: jest.fn(),
}));

jest.mock('@/lib/authSignOutService', () => ({
  endSession: jest.fn(),
  clearSupabaseAuthCookies: jest.fn((response) => response),
}));

import { clearSupabaseAuthCookies, endSession } from '@/lib/authSignOutService';
import { runAuthSignOutHttp } from '@/lib/authSignOutHttpService';
import { createSupabaseClients } from '@/lib/supabaseHelpers';

describe('authSignOutHttpService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (createSupabaseClients as jest.Mock).mockResolvedValue({
      supabase: { auth: { getSession: jest.fn() } },
      admin: { auth: { admin: { signOut: jest.fn() } } },
    });
  });

  test('delegates sign-out flow and clears cookies', async () => {
    const response = await runAuthSignOutHttp();
    const body = await response.json();

    expect(endSession).toHaveBeenCalledWith({
      userClient: expect.any(Object),
      admin: expect.any(Object),
    });
    expect(clearSupabaseAuthCookies).toHaveBeenCalled();
    expect(body.message).toBe('Выход выполнен');
  });
});
