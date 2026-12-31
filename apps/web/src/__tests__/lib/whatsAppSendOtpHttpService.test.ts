import { runWhatsAppSendOtpHttp } from '@/lib/whatsAppSendOtpHttpService';

jest.mock('@/lib/supabaseHelpers', () => ({
  createSupabaseServerClient: jest.fn(),
}));

jest.mock('@/lib/whatsAppSendOtpRouteService', () => ({
  runWhatsAppSendOtpRoute: jest.fn(),
}));

jest.mock('@/lib/log', () => ({
  logError: jest.fn(),
}));

import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { runWhatsAppSendOtpRoute } from '@/lib/whatsAppSendOtpRouteService';

describe('whatsAppSendOtpHttpService', () => {
  const mockSupabase = { auth: { getUser: jest.fn(), updateUser: jest.fn() }, from: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    (createSupabaseServerClient as jest.Mock).mockResolvedValue(mockSupabase);
  });

  test('delegates to route service with server client', async () => {
    (runWhatsAppSendOtpRoute as jest.Mock).mockResolvedValue({
      ok: true,
      data: { message: 'sent' },
    });

    const response = await runWhatsAppSendOtpHttp(
      new Request('http://localhost/api/whatsapp/send-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: '+996555123456' }),
      }),
    );
    const body = await response.json();

    expect(runWhatsAppSendOtpRoute).toHaveBeenCalledWith({
      supabase: mockSupabase,
      phone: '+996555123456',
      address: 'development-local',
      locale: null,
    });
    expect(response.status).toBe(200);
    expect(body.data.message).toBe('sent');
  });

  test('maps route-service errors to api response', async () => {
    (runWhatsAppSendOtpRoute as jest.Mock).mockResolvedValue({
      ok: false,
      error: 'validation',
      message: 'no phone',
      status: 400,
      details: { code: 'no_phone' },
    });

    const response = await runWhatsAppSendOtpHttp(
      new Request('http://localhost/api/whatsapp/send-otp', { method: 'POST' }),
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe('validation');
  });
});

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ kind: 'bearer-client' })),
}));

describe('whatsAppSendOtpHttpService with the mobile Bearer token (B5)', () => {
  test('the code is sent for the token user', async () => {
    jest.clearAllMocks();
    (runWhatsAppSendOtpRoute as jest.Mock).mockResolvedValue({ ok: true, data: { message: 'sent' } });

    const response = await runWhatsAppSendOtpHttp(
      new Request('http://localhost/api/whatsapp/send-otp', {
        method: 'POST',
        headers: { Authorization: 'Bearer app-token' },
        body: JSON.stringify({ phone: '+996555123456' }),
      }),
    );

    expect(response.status).toBe(200);
    expect(runWhatsAppSendOtpRoute).toHaveBeenCalledWith({
      supabase: { kind: 'bearer-client' }, phone: '+996555123456', address: 'development-local', locale: null,
    });
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
});
