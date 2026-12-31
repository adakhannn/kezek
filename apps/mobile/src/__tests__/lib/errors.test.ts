import { ApiError } from '@shared-client/api';

import { createTranslate, translate } from '../../i18n/translate';
import { getApiErrorCode, getBookingLimitMessage, getGuestCaptchaMessage, getWhatsAppOtpLimitMessage, getErrorMessage, isAccountSuspendedError, isAnswerLost, isAuthError, isNetworkError } from '../../lib/errors';

describe('user-facing error mapping', () => {
    test.each([
        [
            new TypeError('Network request failed'),
            'Нет подключения к интернету. Проверьте соединение и попробуйте снова.',
        ],
        [
            Object.assign(new Error('HTTP 500'), { status: 500 }),
            'Сервис временно недоступен. Попробуйте позже.',
        ],
        [
            Object.assign(new Error('Unauthorized'), { status: 401 }),
            'Сессия истекла. Войдите в аккаунт снова.',
        ],
        [
            Object.assign(new Error('Forbidden'), { status: 403 }),
            'У вас недостаточно прав для этого действия.',
        ],
        [
            Object.assign(new Error('booking not found'), { status: 404 }),
            'Запрошенные данные не найдены.',
        ],
        [
            Object.assign(new Error('Server validation failed'), { status: 422 }),
            'Проверьте введенные данные и попробуйте снова.',
        ],
    ])('maps technical error %# to understandable copy', (error, expected) => {
        expect(getErrorMessage(error)).toBe(expected);
    });

    test('preserves a safe localized server message', () => {
        const error = Object.assign(new Error('Этот номер телефона уже используется.'), {
            status: 422,
        });

        expect(getErrorMessage(error)).toBe('Этот номер телефона уже используется.');
    });

    test('a 409 shows the server reason when readable, the generic "refresh" text otherwise (MOBILE M7)', () => {
        // A PT409 business refusal: a review is required, nothing was changed; "try again" would be wrong.
        const review = 'Статус или финансовые данные записи изменились. Требуется проверка; автоматическое исправление не выполнено.';
        expect(getErrorMessage(Object.assign(new Error(review), { status: 409 }))).toBe(review);
        expect(getErrorMessage(Object.assign(new Error('Цена пакета изменилась'), { status: 409 }), undefined, createTranslate('en'))).toBe(
            translate('en', 'cabinet.error.conflict'),
        );
        expect(getErrorMessage(Object.assign(new Error('PACKAGE_PRICE_CHANGED'), { status: 409 }))).toBe(translate('ru', 'cabinet.error.conflict'));
        expect(getErrorMessage(Object.assign(new Error('HTTP 409'), { status: 409 }))).toBe(translate('ru', 'cabinet.error.conflict'));
        expect(getErrorMessage(new Error('duplicate key value'))).toBe(translate('ru', 'cabinet.error.conflict'));
    });

    test('uses an action-specific fallback for an unknown English error', () => {
        expect(
            getErrorMessage(new Error('Internal resolver exploded'), 'Не удалось сохранить изменения.'),
        ).toBe('Не удалось сохранить изменения.');
    });

    test('detects network and authorization errors consistently', () => {
        expect(isNetworkError(new Error('Network request failed'))).toBe(true);
        expect(isAuthError(Object.assign(new Error('JWT expired'), { status: 401 }))).toBe(true);
        expect(isAuthError(new Error('OAuth provider unavailable'))).toBe(false);
    });
});

describe('whether the server has answered at all', () => {
    test('no answer, a timeout and a gateway say nothing about what was done', () => {
        for (const lost of [new TypeError('Network request failed'), new ApiError('Request timeout'), new ApiError('HTTP 504', 504), new ApiError('Internal Server Error', 500, { ok: false, error: 'internal' })]) {
            expect(isAnswerLost(lost)).toBe(true);
        }
    });

    test('a refusal is an answer, also the 503 with the reason of the service itself', () => {
        for (const answered of [new ApiError('busy', 503, { ok: false, error: 'service_unavailable' }), new ApiError('taken', 409, { error: 'booking_slot_unavailable' }), new ApiError('bad', 400), new Error('Internal resolver exploded')]) {
            expect(isAnswerLost(answered)).toBe(false);
        }
    });
});

describe('a readable message is in the script of the screen language', () => {
    const en = createTranslate('en');
    const ky = createTranslate('ky');

    test('English: a client error thrown with t() text and an English 422 answer are shown', () => {
        const queueBlocks = translate('en', 'staff.selection.queueBlocks');
        expect(getErrorMessage(new Error(queueBlocks), 'Could not select the business.', en)).toBe(queueBlocks);

        const serverAnswer = Object.assign(new Error('This phone number is already in use.'), { status: 422 });
        expect(getErrorMessage(serverAnswer, undefined, en)).toBe('This phone number is already in use.');
    });

    test('English: a Cyrillic business name inside an English text keeps it English', () => {
        const named = translate('en', 'staff.selection.queueBlocksNamed', { business: 'Барбершоп Эркин' });
        expect(getErrorMessage(new Error(named), 'Could not select the business.', en)).toBe(named);
    });

    test('English: Russian, technical or empty text gives the English fallback', () => {
        expect(getErrorMessage(new Error('В бизнесе «Low Fade» есть неотправленные изменения смены.'), 'Fallback', en))
            .toBe('Fallback');
        expect(getErrorMessage(Object.assign(new Error('Этот номер телефона уже используется.'), { status: 422 }), undefined, en))
            .toBe(translate('en', 'cabinet.error.invalidInput'));
        expect(getErrorMessage(new TypeError("Cannot read properties of undefined (reading 'id')"), undefined, en))
            .toBe(translate('en', 'cabinet.error.default'));
        expect(getErrorMessage(new Error('   '), 'Fallback', en)).toBe('Fallback');
    });

    test('Kyrgyz and Russian still need Cyrillic', () => {
        const kyMessage = translate('ky', 'staff.selection.queueBlocks');
        expect(getErrorMessage(new Error(kyMessage), 'Запасной текст', ky)).toBe(kyMessage);
        expect(getErrorMessage(new Error('This phone number is already in use.'), 'Запасной текст', ky)).toBe('Запасной текст');
        expect(getErrorMessage(new Error('This phone number is already in use.'), 'Запасной текст')).toBe('Запасной текст');
    });

    test('a blocked account is named as such in every language (KEZEK-MOBILE-2)', () => {
        const granting = Object.assign(new Error('Database error granting user'), { name: 'AuthRetryableFetchError', status: 500 });
        const banned = Object.assign(new Error('User is banned'), { code: 'user_banned', status: 400 });
        expect(isAccountSuspendedError(granting)).toBe(true);
        expect(isAccountSuspendedError(banned)).toBe(true);
        expect(isAccountSuspendedError(Object.assign(new Error('Database error granting user'), { status: 502 }))).toBe(false);
        expect(isAccountSuspendedError(Object.assign(new Error('Internal error'), { status: 500 }))).toBe(false);

        expect(getErrorMessage(granting)).toBe('Ваш аккаунт заблокирован. Если это ошибка, обратитесь в поддержку.');
        expect(getErrorMessage(granting, undefined, createTranslate('ky'))).toBe(translate('ky', 'auth.error.accountSuspended'));
        expect(getErrorMessage(banned, undefined, createTranslate('en'))).toBe(
            'Your account has been blocked. Contact support if you think this is a mistake.',
        );
    });
});

describe('booking limit refusals (20261201090000)', () => {
    const apiError = (status: number, error: string) => Object.assign(new Error('raw server text'), { status, details: { ok: false, error, message: 'raw server text' } });
    test.each([
        ['guest_phone_business_limit', 429, 'С этого номера здесь уже есть 2 записи. Дождитесь визита или отмените одну из них.'],
        ['guest_phone_daily_limit', 429, 'С этого номера сегодня уже сделано 3 записи. Попробуйте завтра или войдите в аккаунт.'],
        ['guest_business_daily_limit', 429, 'Сегодня сюда больше нельзя записаться без входа. Войдите в аккаунт или попробуйте завтра.'],
        ['client_business_limit', 409, 'У вас уже 5 записей сюда. Больше онлайн нельзя: мы бережём время мастеров, чтобы его хватило всем. Отмените лишнюю или позвоните, и вас запишут.'],
        ['client_daily_limit', 409, 'За сегодня у вас уже 10 новых записей, это предел на день: мы бережём время мастеров, чтобы его хватило всем. Попробуйте завтра или позвоните, и вас запишут.'],
        ['booking_too_far_ahead', 400, 'Записаться можно не более чем на 60 дней вперёд. Выберите более близкую дату.'],
        ['invalid_guest_phone', 400, 'Проверьте номер телефона: укажите его в международном формате, например +996 555 123 456.'],
    ] as const)('%s gets its own text, not the generic rate-limit one', (code, status, text) => {
        expect(getApiErrorCode(apiError(status, code))).toBe(code);
        expect(getBookingLimitMessage(apiError(status, code))).toBe(text);
    });
    test('a build that does not know a new limit yet shows the words of the server, not «too many requests»', () => {
        const words = translate('ky', 'booking.error.clientBusinessLimit');
        const error = Object.assign(new Error(words), { status: 409, details: { ok: false, error: 'a_limit_of_tomorrow', message: words } });
        expect(getBookingLimitMessage(error, createTranslate('ky'))).toBeNull();
        expect(getErrorMessage(error, undefined, createTranslate('ky'))).toBe(words);
    });
    test('in the app language', () => {
        const message = getBookingLimitMessage(apiError(429, 'guest_phone_daily_limit'), createTranslate('en'));
        expect(message).toBe('This phone number has already made 3 bookings today. Try again tomorrow or sign in.');
        expect(getBookingLimitMessage(apiError(409, 'booking_slot_unavailable'))).toBeNull();
        expect(getBookingLimitMessage(new Error('x'))).toBeNull();
    });
});

describe('guest booking captcha (security package 2)', () => {
    const apiError = (status: number, error: string) => Object.assign(new Error('raw server text'), { status, details: { ok: false, error, message: 'raw server text' } });
    test.each(['captcha_required', 'captcha_failed'])('%s asks the guest to sign in, in the app language', (code) => {
        expect(getGuestCaptchaMessage(apiError(400, code))).toBe(
            'Запись без входа сейчас доступна только на сайте. Войдите в приложение, чтобы записаться здесь.',
        );
        expect(getGuestCaptchaMessage(apiError(400, code), createTranslate('en'))).toBe(
            'Booking without an account is currently available on the website only. Sign in to the app to book here.',
        );
    });
    test('other errors are not captcha errors', () => {
        expect(getGuestCaptchaMessage(apiError(400, 'validation'))).toBeNull();
        expect(getGuestCaptchaMessage(new Error('x'))).toBeNull();
    });
});

describe('WhatsApp code limits (security package 1)', () => {
    test.each([
        ['phone_rate_limit', 'Слишком много запросов кода на этот номер. Подождите 15 минут и попробуйте снова.'],
        ['phone_daily_limit', 'На этот номер сегодня отправлено слишком много кодов. Попробуйте завтра.'],
        ['phone_blocked', 'Слишком много неверных кодов. Вход по этому номеру заблокирован на 24 часа.'],
        ['address_daily_limit', 'Через ваш интернет сегодня запросили слишком много кодов WhatsApp. Попробуйте завтра. Войти можно и другим способом.'],
        ['global_daily_cap', 'Отправка кодов WhatsApp временно приостановлена. Попробуйте позже. Войти можно и другим способом.'],
        ['country_not_supported', 'Коды WhatsApp отправляются только на номера Кыргызстана (+996 и 9 цифр).'],
        ['account_rate_limit', 'Слишком много запросов кода. Подождите 15 минут и попробуйте снова.'],
        ['account_daily_limit', 'Сегодня запрошено слишком много кодов. Попробуйте завтра.'],
    ])('%s from an ApiError (profile linking) and from an Error with code (sign-in)', (code, text) => {
        const api = Object.assign(new Error('raw'), { status: 429, details: { ok: false, error: 'rate_limit', details: { code } } });
        expect(getWhatsAppOtpLimitMessage(api)).toBe(text);
        expect(getWhatsAppOtpLimitMessage(Object.assign(new Error('raw'), { code }))).toBe(text);
    });
    test('in the app language; other codes are not limits', () => {
        expect(getWhatsAppOtpLimitMessage(Object.assign(new Error('x'), { code: 'phone_blocked' }), createTranslate('en')))
            .toBe('Too many wrong codes. Sign-in with this number is blocked for 24 hours.');
        expect(getWhatsAppOtpLimitMessage(Object.assign(new Error('x'), { code: 'invalid_code' }))).toBeNull();
        expect(getWhatsAppOtpLimitMessage(new Error('x'))).toBeNull();
    });
});
