/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import StaffListClient, { type StaffRow } from './StaffListClient';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});

const master = (id: string, over: Partial<StaffRow> = {}): StaffRow => ({
    id, full_name: `Мастер ${id}`, is_active: true, branch_id: 'b1', branches: { name: 'Центр' }, has_account: true, has_services: true, has_schedule: true, ...over,
});
const row = (name: string) => screen.getByText(name).closest('li')!;

test('a line leads to the card and says what keeps clients from booking', () => {
    render(<StaffListClient initialRows={[master('1'), master('2', { has_services: false, has_schedule: false, has_account: false })]} />);
    expect(within(row('Мастер 1')).getByRole('link').getAttribute('href')).toBe('/dashboard/staff/1');
    expect(row('Мастер 1').textContent).not.toMatch(/Нет |Приглашение|Центр/);
    expect(row('Мастер 2').textContent).toContain('Нет услуг');
    expect(row('Мастер 2').textContent).toContain('Нет графика');
    expect(row('Мастер 2').textContent).toContain('Нет входа в Kelchi');
    // Dismissal is on the card, behind a question.
    expect(screen.queryByRole('button')).toBeNull();
});

test('nobody is called unready when it could not be read', () => {
    render(<StaffListClient initialRows={[master('1', { has_services: null, has_schedule: null, has_account: undefined })]} />);
    expect(row('Мастер 1').textContent).not.toContain('Нет ');
});

test('an invitation without an answer is shown instead of the missing account', () => {
    render(<StaffListClient initialRows={[master('1', { has_account: false }), master('2')]} pendingInvitationStaffIds={['1']} />);
    expect(row('Мастер 1').textContent).toContain('Приглашение отправлено');
    expect(row('Мастер 1').textContent).not.toContain('Нет входа');
    expect(screen.getAllByText('Приглашение отправлено')).toHaveLength(1);
});

test('the branch is named only when there are several', () => {
    render(<StaffListClient initialRows={[master('1'), master('2', { branch_id: 'b2', branches: { name: 'Юг' } })]} />);
    expect(row('Мастер 1').textContent).toContain('Центр');
    expect(row('Мастер 2').textContent).toContain('Юг');
});

test('hidden people are folded and can be brought back', () => {
    render(<StaffListClient initialRows={[master('1'), master('2', { is_active: false, has_schedule: false })]} />);
    const hidden = screen.getByTestId('staff-hidden') as HTMLDetailsElement;
    expect(hidden.open).toBe(false);
    expect(hidden.textContent).toContain('Скрытые сотрудники: 1');
    expect(within(hidden).getByRole('button', { name: 'Восстановить', hidden: true })).toBeTruthy();
    expect(row('Мастер 2').textContent).not.toContain('Нет графика');
    expect(within(screen.getByTestId('staff-list')).queryByText('Мастер 2')).toBeNull();
});

test('a long list is searched by name, the hidden ones too', () => {
    const many = [...Array.from({ length: 10 }, (_, index) => master(String(index))), master('gone', { full_name: 'Нургуль', is_active: false })];
    const { unmount } = render(<StaffListClient initialRows={many.slice(0, 10)} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    unmount();

    render(<StaffListClient initialRows={many} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Поиск по имени' }), { target: { value: 'нур' } });
    expect((screen.getByTestId('staff-hidden') as HTMLDetailsElement).open).toBe(true);
    expect(screen.queryByTestId('staff-list')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'никто' } });
    expect(screen.getByText('Никого не нашли.')).toBeTruthy();
});

test('an empty team says what to do', () => {
    render(<StaffListClient initialRows={[]} />);
    expect(screen.getByText('Пока нет сотрудников')).toBeTruthy();
});
