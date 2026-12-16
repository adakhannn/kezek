/** The app's one phone field: +996 is shown, 9 digits are typed, another country starts with «+». */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import PhoneField from '../../components/ui/PhoneField';

const onChange = jest.fn();

function Form({ saved = '', error }: { saved?: string; error?: string }) {
    const [phone, setPhone] = useState(saved);
    return (
        <PhoneField
            label="Телефон"
            testID="phone"
            value={phone}
            error={error}
            onChangeText={(value) => { onChange(value); setPhone(value); }}
        />
    );
}
const field = () => screen.getByTestId('phone');

beforeEach(() => onChange.mockClear());

test('typing or pasting a Kyrgyz number in any form gives E.164', () => {
    render(<Form />);
    expect(field().props).toMatchObject({ value: '', placeholder: '555 123 456', keyboardType: 'phone-pad', autoComplete: 'tel' });
    expect(screen.getByText('+996')).toBeTruthy();
    for (const text of ['555123456', '0555123456', '996555123456', '+996 555 12-34-56']) {
        fireEvent.changeText(field(), '');
        fireEvent.changeText(field(), text);
        expect(onChange).toHaveBeenLastCalledWith('+996555123456');
        expect(field().props.value).toBe('555 123 456');
    }
    // The screen reader hears the code with the label.
    expect(screen.getByLabelText('Телефон, +996')).toBeTruthy();
});

test('«+» switches to a whole international number, clearing the field brings +996 back', () => {
    render(<Form />);
    fireEvent.changeText(field(), '+');
    expect(screen.queryByText('+996')).toBeNull();
    fireEvent.changeText(field(), '+7 701 123 45 67');
    expect(onChange).toHaveBeenLastCalledWith('+77011234567');
    expect(field().props.value).toBe('+7 701 123 45 67');
    fireEvent.changeText(field(), '');
    expect(screen.getByText('+996')).toBeTruthy();
});

test('a saved number opens formatted and is not rewritten; an unfinished one is reported on leaving the field', () => {
    const view = render(<Form saved="0555 12-34-56" />);
    expect(field().props.value).toBe('555 123 456');
    fireEvent(field(), 'blur');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.changeText(field(), '555 123 45');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent(field(), 'blur');
    expect(screen.getByText('Введите 9 цифр после +996. Номер другой страны начните с «+».')).toBeTruthy();
    view.rerender(<Form error="Ошибка формы" />);
    expect(screen.getByText('Ошибка формы')).toBeTruthy();
});
