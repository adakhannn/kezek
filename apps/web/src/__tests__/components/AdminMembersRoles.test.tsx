/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import MembersClient from '@/app/admin/businesses/[id]/members/MembersClient';
import NewMemberExisting from '@/app/admin/businesses/[id]/members/new/NewMemberExisting';

const answer = (body: unknown) => jest.fn().mockResolvedValue({ ok: true, json: async () => body });

describe('platform panel: roles of a business member', () => {
    const realFetch = global.fetch;
    beforeEach(() => { window.localStorage.setItem('kezek_locale', 'ru'); });
    afterEach(() => { global.fetch = realFetch; });

    test('an existing admin is shown and can be removed; administrator is not offered, manager exists no more', async () => {
        global.fetch = answer({ ok: true, items: [{ user_id: 'u1', email: null, phone: null, full_name: 'Test Person', roles: ['admin'] }] }) as never;
        render(<LanguageProvider initialLocale="ru"><MembersClient bizId="biz" canManage /></LanguageProvider>);

        await screen.findByText('Test Person');
        expect(screen.getByText('Администратор')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Убрать роль' }) as HTMLButtonElement).disabled).toBe(false);
        const offered = screen.getAllByRole('button').map((button) => button.textContent?.trim());
        expect(offered).toEqual(expect.arrayContaining(['Владелец', 'Сотрудник', 'Клиент']));
        expect(offered).not.toContain('Администратор');
        expect(document.body.textContent).not.toMatch(/Менеджер/);
    });

    test('a new member is an owner or a staff member', async () => {
        global.fetch = answer({ ok: true, items: [] }) as never;
        render(<LanguageProvider initialLocale="ru"><NewMemberExisting baseURL="http://localhost" bizId="biz" /></LanguageProvider>);

        expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Владелец', 'Сотрудник']);
    });
});
