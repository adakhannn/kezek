import { fillText } from './fillText';

describe('fillText', () => {
    it('fills the places and leaves the unknown ones', () => {
        expect(fillText('{a} и {b}, {c}', { a: 1, b: '$& {a}' })).toBe('1 и $& {a}, {c}');
    });
    it('keeps the quotes around a plain name', () => {
        expect(fillText('«{business}» приглашает вас', { business: 'Ак-Буура' })).toBe('«Ак-Буура» приглашает вас');
        expect(fillText('Open “{name}”', { name: 'Salon' })).toBe('Open “Salon”');
    });
    it.each(['Барбершоп «Ак-Буура»', '"Сулуу" салону', 'Салон &quot;Ак&quot;'])('adds no second pair to %s', (name) => {
        expect(fillText('В «{business}»: {business}', { business: name })).toBe(`В ${name}: ${name}`);
        expect(fillText('At “{business}”', { business: name })).toBe(`At ${name}`);
    });
});
