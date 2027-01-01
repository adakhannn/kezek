import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';

import { StaffQrRow } from '../../components/StaffQr';

jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

const LINK = { url: 'https://kelchi.kg/b/ak-buura?staff=0000000a', name: 'Бакыт', place: 'Барбершоп «Ак-Буура»' };

it('opens the code of the master with the name, the place and the link', () => {
    render(<StaffQrRow link={LINK} own />);
    expect(screen.queryByTestId('staff-qr-code')).toBeNull();
    fireEvent.press(screen.getByTestId('staff-qr'));
    expect(screen.getByText('Ваш QR-код')).toBeTruthy();
    expect(screen.getByTestId('staff-qr-code').props.accessibilityLabel).toBe('QR-код: Бакыт');
    expect(screen.getByText(LINK.place)).toBeTruthy();
    expect(screen.getByText('Клиент наводит камеру телефона и записывается к вам.')).toBeTruthy();
    expect(screen.getByText(LINK.url)).toBeTruthy();
});

it('the owner reads whose code it is and sends the same link', () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    render(<StaffQrRow link={LINK} />);
    fireEvent.press(screen.getByTestId('staff-qr'));
    expect(screen.getByText('Клиент наводит камеру телефона и записывается к этому мастеру.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('staff-qr-share'));
    expect(share).toHaveBeenCalledWith({ message: LINK.url, url: LINK.url });
});

it.each([null, undefined])('no row for a master nobody can book yet or an older server (%s)', (link) => {
    render(<StaffQrRow link={link} />);
    expect(screen.queryByTestId('staff-qr')).toBeNull();
});
