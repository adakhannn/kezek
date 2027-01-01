/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import { LineCertificate, LineCertificateContext, OpenedCertificateBanner, type CertificateAnswer, type OpenedCertificate } from '@/app/staff/finance/components/LineCertificate';
import type { ShiftItem } from '@/app/staff/finance/types';

const item = { id: 'line', clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 1000, consumablesAmount: 0 } as ShiftItem;
const here: OpenedCertificate = { code: '7KQM2X9DVT4B', left: 700, bizName: 'Пример', here: true };
const nb = (text: string) => text.replace(/\u00a0|\u202f/g, ' ');
const set = jest.fn<Promise<CertificateAnswer>, [number, string | null]>();

function show(props: { line?: Partial<ShiftItem>; opened?: OpenedCertificate | null; banner?: boolean } = {}) {
    return render(
        <LanguageProvider>
            <LineCertificateContext.Provider value={{ opened: props.opened ?? null, set }}>
                {props.banner ? <OpenedCertificateBanner onClients={() => undefined} /> : <LineCertificate item={{ ...item, ...props.line }} idx={3} disabled={false} />}
            </LineCertificateContext.Provider>
        </LanguageProvider>,
    );
}
beforeEach(() => {
    set.mockReset();
    document.cookie = 'kezek_lang=ru; path=/';
    window.localStorage.setItem('kezek_locale', 'ru');
});

test('the code is typed and taken off; what happened is said', async () => {
    set.mockResolvedValue({ ok: true, amount: 700, left: 0 });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Оплата сертификатом' }));
    fireEvent.change(screen.getByLabelText('Код сертификата'), { target: { value: '7kqm-2x9d-vt4b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Списать' }));
    expect(nb((await screen.findByRole('status')).textContent ?? '')).toBe('Списано 700 сом. На сертификате осталось 0 сом.');
    expect(set).toHaveBeenCalledWith(3, '7KQM2X9DVT4B');
});
test('a wrong code and a line without a price never reach the server', () => {
    const { unmount } = show({ opened: here, line: { serviceAmount: 0 } });
    fireEvent.click(screen.getByRole('button', { name: 'Списать' }));
    expect(screen.getByText('Сначала укажите цену услуги.')).toBeTruthy();
    unmount();
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Оплата сертификатом' }));
    fireEvent.change(screen.getByLabelText('Код сертификата'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Списать' }));
    expect(screen.getByText('В коде 12 букв и цифр. Проверьте его.')).toBeTruthy();
    expect(set).not.toHaveBeenCalled();
});
test('from the QR the code is already there; a refusal keeps it', async () => {
    set.mockResolvedValue({ ok: false, message: 'Срок сертификата закончился' });
    show({ opened: here });
    expect((screen.getByLabelText('Код сертификата') as HTMLInputElement).value).toBe('7KQM-2X9D-VT4B');
    fireEvent.click(screen.getByRole('button', { name: 'Списать' }));
    expect(await screen.findByText('Срок сертификата закончился')).toBeTruthy();
    expect((screen.getByLabelText('Код сертификата') as HTMLInputElement).value).toBe('7KQM-2X9D-VT4B');
});
test('a paid line says what the guest still pays and lets the certificate off', async () => {
    set.mockResolvedValue({ ok: true, amount: 0, left: 700 });
    show({ line: { certificateId: 'c', certificateAmount: 700 } });
    const text = nb(screen.getByTestId('line-certificate').textContent ?? '');
    expect(text).toContain('Сертификат: 700 сом');
    expect(text).toContain('Гость доплачивает 300 сом');
    fireEvent.click(screen.getByRole('button', { name: 'Снять сертификат' }));
    await screen.findByText('Сертификат снят, сумма вернулась на него.');
    expect(set).toHaveBeenCalledWith(3, null);
});
test('a certificate of another business is not offered to the lines', () => {
    const other = { ...here, here: false, bizName: 'Другой салон' };
    const { unmount } = show({ opened: other, banner: true });
    expect(screen.getByText(/Это сертификат «Другой салон»/)).toBeTruthy();
    unmount();
    show({ opened: other });
    expect((screen.getByLabelText('Код сертификата') as HTMLInputElement).value).toBe('');
});
