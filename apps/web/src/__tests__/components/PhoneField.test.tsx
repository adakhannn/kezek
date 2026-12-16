/** @jest-environment jsdom */
/** The website's one phone field: +996 is shown, 9 digits are typed, another country starts with «+». */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { PhoneField } from '@/components/ui/PhoneField';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => ru[key] ?? key }) }));

const onChange = jest.fn();

function Form({ saved = '', forCode }: { saved?: string; forCode?: boolean }) {
    const [phone, setPhone] = useState(saved);
    return (
        <form>
            <PhoneField label="Телефон" forCode={forCode} helperText="Для звонков" value={phone} onChange={(value) => { onChange(value); setPhone(value); }} />
        </form>
    );
}
const field = () => screen.getByLabelText('Телефон') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });

beforeEach(() => onChange.mockClear());

test('typing or pasting a Kyrgyz number in any form gives E.164', () => {
    render(<Form />);
    expect([field().type, field().inputMode, field().autocomplete, field().placeholder]).toEqual(['tel', 'tel', 'tel', '555 123 456']);
    for (const text of ['555123456', '0555123456', '996555123456', '+996 555 12-34-56']) {
        type('');
        type(text);
        expect(onChange).toHaveBeenLastCalledWith('+996555123456');
        expect(field().value).toBe('555 123 456');
    }
    const described = field().getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent);
    expect(described).toEqual(['Код страны +996 уже указан.', 'Для звонков. Номер другой страны начните с «+».']);
});

test('«+» switches to a whole international number, clearing the field brings +996 back', () => {
    render(<Form />);
    type('+');
    expect(screen.queryByText('+996')).toBeNull();
    type('+77011234567');
    expect(onChange).toHaveBeenLastCalledWith('+77011234567');
    expect(field().value).toBe('+7 701 123 45 67');
    type('');
    expect(screen.getByText('+996')).toBeTruthy();
});

test('a saved number opens formatted and is not rewritten', () => {
    const view = render(<Form saved="996555123456" />);
    expect(field().value).toBe('555 123 456');
    fireEvent.blur(field());
    expect(onChange).not.toHaveBeenCalled();
    view.unmount();
    render(<Form saved="+77011234567" />);
    expect(field().value).toBe('+7 701 123 45 67');
});

test('an unfinished number stops the form and is reported on leaving the field', () => {
    render(<Form />);
    type('55512');
    expect(field().checkValidity()).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.blur(field());
    expect(screen.getByRole('alert').textContent).toBe('Введите 9 цифр после +996. Номер другой страны начните с «+».');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    type('555123456');
    expect(field().checkValidity()).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
    type('+7701');
    fireEvent.blur(field());
    expect(screen.getByRole('alert').textContent).toContain('+7 701 123 45 67');
});

test('the caret stays at the edited digit', () => {
    render(<Form saved="+996555123456" />);
    field().focus();
    const place = jest.spyOn(field(), 'setSelectionRange');
    // a 9 typed after the first group: «5559 123 456»
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), '5559 123 456');
    field().setSelectionRange(4, 4);
    fireEvent.input(field());
    expect(field().value).toBe('555 912 3456');
    expect(place).toHaveBeenLastCalledWith(5, 5);
});

test('where a WhatsApp code is sent, other countries are not offered', () => {
    render(<Form forCode />);
    type('55512');
    fireEvent.blur(field());
    expect(screen.getByRole('alert').textContent).toBe('Введите 9 цифр после +996.');
    type('555123456');
    expect(document.body.textContent).not.toContain('другой страны');
});
