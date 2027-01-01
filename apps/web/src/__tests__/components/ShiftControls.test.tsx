/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import { ShiftControls } from '@/app/staff/finance/components/ShiftControls';
import { ShiftHeader } from '@/app/staff/finance/components/ShiftHeader';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ t: (key: string, fallback: string) => staffRu[key as keyof typeof staffRu] ?? fallback }),
}));

const base = {
    hasShift: false, isOpen: false, isClosed: false, isDayOff: false,
    loading: false, saving: false, onOpenShift: jest.fn(), onCloseShift: jest.fn(), onRefresh: jest.fn(),
};

it('explains a day off without offering shift opening', () => {
    render(<ShiftControls {...base} isDayOff />);
    expect(screen.getByText(staffRu['staff.finance.shift.dayOff'])).toBeTruthy();
    expect(screen.queryByRole('button', {name:'Открыть смену'})).toBeNull();
});

it('tells the owner whose day off it is and what to do', () => {
    render(<ShiftControls {...base} isDayOff staffId="staff" />);
    expect(screen.getByText(staffRu['staff.finance.shift.dayOffOwner'])).toBeTruthy();
    expect(screen.queryByText(staffRu['staff.finance.shift.dayOff'])).toBeNull();
});

it('opens an available workday through the supplied action', () => {
    render(<ShiftControls {...base} />);
    fireEvent.click(screen.getByRole('button', {name:'Открыть смену'}));
    expect(base.onOpenShift).toHaveBeenCalledTimes(1);
});

it('does not allow opening before authoritative availability has loaded', () => {
    render(<ShiftControls {...base} loading />);
    expect((screen.getByRole('button', {name:'Открыть смену'}) as HTMLButtonElement).disabled).toBe(true);
});

it('keeps an existing open shift actionable even if schedule later becomes a day off', () => {
    render(<ShiftControls {...base} hasShift isOpen isDayOff />);
    expect(screen.queryByText(staffRu['staff.finance.shift.dayOff'])).toBeNull();
    expect(screen.getByRole('button', {name:'Закрыть смену'})).toBeTruthy();
});

it('does not open a shift of a former day, and still opens a closed one again', () => {
    const { rerender } = render(<ShiftControls {...base} pastDay staffId="staff" />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<ShiftControls {...base} pastDay hasShift isClosed staffId="staff" />);
    expect(screen.getByRole('button', {name:staffRu['staff.finance.shift.reopen']})).toBeTruthy();
});

it('lets the owner choose the day of a master\'s shift; a master sees the day only', () => {
    const header = { shiftDate: new Date('2026-12-31T12:00:00'), onShiftDateChange: jest.fn(), shift: null, status: 'none' as const };
    const { rerender } = render(<ShiftHeader {...header} staffId="staff" />);
    expect(screen.getByTestId('date-picker')).toBeTruthy();
    rerender(<ShiftHeader {...header} />);
    expect(screen.queryByTestId('date-picker')).toBeNull();
    expect(screen.getByText('31.12.2026')).toBeTruthy();
});

it('keeps manager closed-shift reopening control', () => {
    render(<ShiftControls {...base} hasShift isClosed staffId="staff" />);
    expect(screen.getByRole('button', {name:staffRu['staff.finance.shift.reopen']})).toBeTruthy();
    expect(screen.queryByRole('button', {name:'Открыть смену'})).toBeNull();
});


it('does not offer manager-only reopen in the staff workspace', () => {
    render(<ShiftControls {...base} hasShift isClosed />);
    expect(screen.queryByRole('button', { name: staffRu['staff.finance.shift.reopen'] })).toBeNull();
});
