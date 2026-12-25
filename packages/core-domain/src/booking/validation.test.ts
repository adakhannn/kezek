import { validateCreateBookingParams, validateCreateGuestBookingParams } from './validation';

describe('core-domain/booking/validation', () => {
    test('validateCreateBookingParams допускает отсутствие services и валидирует базовые поля', () => {
        const result = validateCreateBookingParams({
            biz_id: 'biz-1',
            branch_id: 'branch-1',
            service_id: 'service-1',
            staff_id: 'staff-1',
            start_at: '2025-01-01T10:00:00.000Z',
        });

        expect(result.valid).toBe(true);
        expect(result.data).toEqual({
            biz_id: 'biz-1',
            branch_id: 'branch-1',
            service_id: 'service-1',
            staff_id: 'staff-1',
            start_at: '2025-01-01T10:00:00.000Z',
            services: undefined,
        });
    });

    test('the number a client typed goes on with the booking; nothing is added without one', () => {
        const booking = { biz_id: 'biz-1', branch_id: 'branch-1', service_id: 'service-1', staff_id: 'staff-1', start_at: '2025-01-01T10:00:00.000Z' };
        expect(validateCreateBookingParams({ ...booking, client_phone: ' +996555123456 ' }).data).toMatchObject({ client_phone: '+996555123456' });
        for (const client_phone of [undefined, '', '  ', 5]) expect(validateCreateBookingParams({ ...booking, client_phone }).data).not.toHaveProperty('client_phone');
    });

    test('the wish goes on with the booking, of an account and of a guest, as one line; an empty one never stops it', () => {
        const booking = { biz_id: 'biz-1', branch_id: 'branch-1', service_id: 'service-1', staff_id: 'staff-1', start_at: '2025-01-01T10:00:00.000Z' };
        const guest = { ...booking, client_name: 'Test', client_phone: '+996555000000' };
        for (const validate of [(client_note: unknown) => validateCreateBookingParams({ ...booking, client_note }), (client_note: unknown) => validateCreateGuestBookingParams({ ...guest, client_note })]) {
            expect(validate('  Длинные волосы,\n\t без разговоров  ').data).toMatchObject({ client_note: 'Длинные волосы, без разговоров' });
            for (const client_note of [undefined, null, '', '   ', 5, {}]) {
                const result = validate(client_note);
                expect(result.valid).toBe(true);
                expect(result.data).not.toHaveProperty('client_note');
            }
        }
    });

    test('«Любой мастер» goes on with the booking, only as the very word of the client', () => {
        const booking = { biz_id: 'biz-1', branch_id: 'branch-1', service_id: 'service-1', staff_id: 'staff-1', start_at: '2025-01-01T10:00:00.000Z' };
        const guest = { ...booking, client_name: 'Test', client_phone: '+996555000000' };
        expect(validateCreateBookingParams({ ...booking, any_staff: true }).data).toMatchObject({ staff_id: 'staff-1', any_staff: true });
        expect(validateCreateGuestBookingParams({ ...guest, any_staff: true }).data).toMatchObject({ staff_id: 'staff-1', any_staff: true });
        for (const any_staff of [undefined, false, 'true', 1, null]) {
            expect(validateCreateBookingParams({ ...booking, any_staff }).data).not.toHaveProperty('any_staff');
            expect(validateCreateGuestBookingParams({ ...guest, any_staff }).data).not.toHaveProperty('any_staff');
        }
    });

    test('validateCreateBookingParams валидирует массив services и нормализует элементы', () => {
        const result = validateCreateBookingParams({
            biz_id: 'biz-1',
            service_id: 'service-main',
            staff_id: 'staff-1',
            start_at: '2025-01-01T10:00:00.000Z',
            services: [
                { service_id: ' service-1 ', duration_min: 30 },
                { service_id: 'service-2', duration_min: 45, order_index: 2, price_from: 100, price_to: 150 },
            ],
        });

        expect(result.valid).toBe(true);
        expect(result.data?.services).toEqual([
            { service_id: 'service-1', duration_min: 30 },
            { service_id: 'service-2', duration_min: 45, order_index: 2, price_from: 100, price_to: 150 },
        ]);
    });

    test('validateCreateBookingParams возвращает ошибку, если services передан как пустой массив', () => {
        const result = validateCreateBookingParams({
            biz_id: 'biz-1',
            service_id: 'service-main',
            staff_id: 'staff-1',
            start_at: '2025-01-01T10:00:00.000Z',
            services: [],
        });

        expect(result.valid).toBe(false);
        expect(result.error).toBe('Если передан массив services, он не должен быть пустым');
    });

    test('validateCreateGuestBookingParams пробрасывает services и нормализует остальные поля', () => {
        const result = validateCreateGuestBookingParams({
            biz_id: 'biz-1',
            branch_id: 'branch-1',
            service_id: 'service-main',
            staff_id: 'staff-1',
            start_at: '2025-01-01T10:00:00.000Z',
            client_name: ' Test ',
            client_phone: ' +996 555 00-00-00 ',
            services: [{ service_id: 'service-1', duration_min: 30 }],
        });

        expect(result.valid).toBe(true);
        expect(result.data).toMatchObject({
            biz_id: 'biz-1',
            branch_id: 'branch-1',
            service_id: 'service-main',
            staff_id: 'staff-1',
            client_name: 'Test',
            client_phone: '+996555000000',
        });
        expect(result.data?.services).toEqual([{ service_id: 'service-1', duration_min: 30 }]);
    });
});

