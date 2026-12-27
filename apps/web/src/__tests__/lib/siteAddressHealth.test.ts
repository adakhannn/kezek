import { SITE_ADDRESS_PAID_UNTIL, siteAddressAlert, siteAddressHealth } from '@/lib/siteAddressHealth';

const daysBefore = (days: number) => new Date(Date.parse(`${SITE_ADDRESS_PAID_UNTIL}T09:00:00Z`) - days * 24 * 60 * 60 * 1000);

test('far from the end: the date and the days left, no alert', () => {
    const address = siteAddressHealth(daysBefore(200));
    expect(address).toEqual({ ok: true, host: 'kelchi.kg', paidUntil: SITE_ADDRESS_PAID_UNTIL, daysLeft: 200 });
    expect(siteAddressAlert(address)).toBeNull();
});

test.each([[61, null], [60, 'warning'], [15, 'warning'], [14, 'error'], [0, 'error'], [-3, 'error']])(
    '%d days before the end the daily check says %s', (days, type) => {
        const address = siteAddressHealth(daysBefore(days));
        expect(address.daysLeft).toBe(days);
        expect(siteAddressAlert(address)?.type ?? null).toBe(type);
    });

test('the alert says until when the address is paid and where to pay', () => {
    expect(siteAddressAlert(siteAddressHealth(daysBefore(30)))).toEqual({
        type: 'warning',
        message: `Адрес kelchi.kg оплачен до ${SITE_ADDRESS_PAID_UNTIL}, осталось дней: 30. Пополните счёт в кабинете cctld.kg`,
        details: { host: 'kelchi.kg', paidUntil: SITE_ADDRESS_PAID_UNTIL, daysLeft: 30 },
    });
});

test('the day changes at midnight in Bishkek', () => {
    const lastSecond = siteAddressHealth(new Date('2027-10-27T17:59:59Z'));
    const nextDay = siteAddressHealth(new Date('2027-10-27T18:00:00Z'));
    expect(lastSecond.daysLeft - nextDay.daysLeft).toBe(1);
});
