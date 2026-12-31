import {
  exchangeWhatsAppWebSession,
  mapStartError,
  mapVerifyError,
  startWhatsAppWebAuth,
  verifyWhatsAppWebOtp,
} from '@/app/auth/whatsapp/whatsAppWebAuthClient';

function mockResponse(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(payload),
  } as unknown as Response;
}

describe('whatsAppWebAuthClient', () => {
  test('start -> verify -> exchange happy path works', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        mockResponse(200, {
          ok: true,
          data: {
            attemptId: 'attempt-1',
            maskedDestination: '+********4029',
            expiresAt: '2026-05-20T10:00:00.000Z',
          },
        }),
      )
      .mockResolvedValueOnce(
        mockResponse(200, {
          ok: true,
          data: {
            status: 'approved',
            attemptId: 'attempt-1',
            exchangeCode: 'ABC123',
          },
        }),
      )
      .mockResolvedValueOnce(
        mockResponse(200, {
          ok: true,
          data: {
            accessToken: 'at-1',
            refreshToken: 'rt-1',
          },
        }),
      );

    const start = await startWhatsAppWebAuth(fetcher as unknown as typeof fetch, '+996500574029', 'a'.repeat(64), undefined, 'ky');
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({ 'x-kezek-locale': 'ky' });
    expect(start.attemptId).toBe('attempt-1');

    const verify = await verifyWhatsAppWebOtp(fetcher as unknown as typeof fetch, {
      attemptId: start.attemptId,
      phone: '+996500574029',
      code: '123456',
    });
    expect(verify.status).toBe('approved');
    expect(verify.exchangeCode).toBe('ABC123');

    const exchange = await exchangeWhatsAppWebSession(
      fetcher as unknown as typeof fetch,
      verify.exchangeCode!,
      'v'.repeat(64),
    );
    expect(exchange).toEqual({ accessToken: 'at-1', refreshToken: 'rt-1' });
  });

  test('maps 503 service_unavailable to user-friendly start message', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      mockResponse(503, {
        ok: false,
        error: 'service_unavailable',
        message: 'WhatsApp mobile auth is disabled by feature flag/rollout',
      }),
    );

    await expect(
      startWhatsAppWebAuth(fetcher as unknown as typeof fetch, '+996500574029', 'a'.repeat(64)),
    ).rejects.toThrow(
      'Вход через WhatsApp временно недоступен для вашего профиля. Попробуйте позже.',
    );
  });

  test.each([
    ['the codes of this address are used up', mapStartError, 'address_daily_limit', 'Через ваш интернет сегодня запросили слишком много кодов WhatsApp. Попробуйте завтра. Войти можно и другим способом.'],
    ['the codes of the day are used up', mapStartError, 'global_daily_cap', 'Отправка кодов WhatsApp временно приостановлена. Попробуйте позже. Войти можно и другим способом.'],
    ['the number is blocked after wrong codes', mapVerifyError, 'phone_blocked', 'Слишком много неверных кодов. Вход по этому номеру заблокирован на 24 часа.'],
  ] as const)('%s: the person reads why and when to come back, not «подождите немного»', (_name, map, code, message) => {
    expect(map(429, { ok: false, error: 'rate_limit', message, details: { code, retryAfter: 3600 } })).toBe(message);
  });

  test('too many requests in a row: the general advice to wait a little', () => {
    const answer = { ok: false, error: 'rate_limit_exceeded', message: 'Превышен лимит запросов. Попробуйте через 840 секунд.', retryAfter: 840 };
    expect(mapStartError(429, answer)).toBe('Слишком много попыток. Подождите немного и попробуйте снова.');
    expect(mapVerifyError(429, answer)).toBe('Слишком много попыток проверки. Подождите немного и повторите.');
    expect(mapStartError(429, null)).toBe('Слишком много попыток. Подождите немного и попробуйте снова.');
  });

  test('start error mapper keeps fallback behavior for unknown statuses', () => {
    const message = mapStartError(400, { message: 'validation failed' });
    expect(message).toBe('validation failed');
  });
});
