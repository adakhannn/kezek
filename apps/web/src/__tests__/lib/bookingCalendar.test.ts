import { bookingCalendarIcs, fitsCalendar } from '@/lib/bookingCalendar';

const row = {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'confirmed',
    start_at: '2026-12-28T04:00:00Z',
    end_at: '2026-12-28T05:30:00Z',
    staff_name: 'Айбек',
    services: [{ name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut' }, { name_ru: 'Борода', name_ky: null, name_en: null }],
    salon: {
        name: 'Салон Ак', slug: 'salon-ak', phones: null, contact_phone: '+996555000001', contact_whatsapp: null,
        branch: { name: 'Центр', address: 'ул. Ленина, 1', lat: null, lon: null, contact_phone: null, contact_whatsapp: null, inherit_business_contacts: true },
    },
};
const build = (over: object = {}, locale: 'ru' | 'ky' | 'en' = 'ru') =>
    bookingCalendarIcs({ ...row, ...over }, { locale, origin: 'https://kezek.test', stampISO: '2026-12-23T00:00:00Z' }).replace(/\r\n /g, '');

test('the event says what, where, when, who and how to reach the salon', () => {
    const ics = build();
    expect(ics).toContain('UID:11111111-1111-4111-8111-111111111111@kezek.kg\r\n');
    expect(ics).toContain('DTSTART:20261228T040000Z\r\n');
    expect(ics).toContain('DTEND:20261228T053000Z\r\n');
    expect(ics).toContain('SUMMARY:Стрижка\\, Борода — Салон Ак\r\n');
    expect(ics).toContain('LOCATION:ул. Ленина\\, 1\r\n');
    expect(ics).toContain('DESCRIPTION:Мастер: Айбек\\nТелефон: +996555000001\\nЕсли салон перенесёт запись\\, новое время будет на её странице.\\n\\nhttps://kezek.test/booking/11111111-1111-4111-8111-111111111111\r\n');
    expect(ics).toContain('STATUS:CONFIRMED\r\n');
    expect(ics).toContain('TRIGGER:-PT120M\r\n');
});

test('a visit the salon has not confirmed is tentative; another language', () => {
    expect(build({ status: 'hold' })).toContain('STATUS:TENTATIVE\r\n');
    expect(build({}, 'en')).toContain('SUMMARY:Haircut');
    expect(build({}, 'en')).toContain('Master: Айбек');
});

test('a receipt without the salon (an older database) still makes an event', () => {
    const ics = build({ salon: undefined, staff_name: null });
    expect(ics).toContain('SUMMARY:Стрижка\\, Борода\r\n');
    expect(ics).not.toContain('LOCATION');
});

test.each([['hold', true], ['confirmed', true], ['cancelled', false], ['paid', false], ['no_show', false]])('%s fits a calendar: %s', (status, expected) => {
    expect(fitsCalendar(status)).toBe(expected);
});
