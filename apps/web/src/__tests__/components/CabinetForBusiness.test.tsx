/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { CabinetForBusiness } from '@/app/cabinet/components/CabinetForBusiness';
import type { ShellRoles } from '@/lib/shellAccount';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key }),
}));

const CLIENT: ShellRoles = { hasDashboard: false, hasAdministrator: false, hasStaff: false, hasCabinet: true, hasAdmin: false };
const APPLICATIONS = [['Подключить бизнес', '/business/apply'], ['Стать сотрудником', '/business/staff-apply']];

describe('«Для бизнеса» on the cabinet profile', () => {
    test.each<[string, Partial<ShellRoles>, string[][]]>([
        ['a plain client sees only the two applications', {}, []],
        ['an owner who is also staff gets both cabinets first', { hasDashboard: true, hasStaff: true }, [['Бизнес', '/dashboard'], ['Работа', '/staff']]],
        ['an administrator finds their own cabinet', { hasAdministrator: true, hasStaff: true }, [['Кабинет администратора', '/administrator'], ['Работа', '/staff']]],
        ['the platform admin', { hasAdmin: true }, [['Админ-панель', '/admin']]],
    ])('%s, at once and without a dismiss button', (_name, roles, cabinets) => {
        render(<CabinetForBusiness roles={{ ...CLIENT, ...roles }} />);
        expect(screen.getByRole('heading', { name: 'Для бизнеса' })).toBeTruthy();
        expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([...cabinets, ...APPLICATIONS]);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
