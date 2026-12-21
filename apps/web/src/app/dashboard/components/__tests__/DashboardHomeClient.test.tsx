/**
 * @jest-environment jsdom
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';

import { DashboardHomeClient } from '../DashboardHomeClient';

import { launchChecklist } from './launchFixture';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({
        locale: 'ru' as const,
        t: (_key: string, fallback?: string) => fallback ?? _key,
    }),
}));

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

const emptyProps = {
    bizName: 'Business', bizCity: null, formattedDate: '2026-09-17T00:00:00Z', timezone: 'Asia/Bishkek',
    bookingsToday: 0, staffActive: 0, servicesActive: 0, branchesCount: 0,
    needOnboarding: true, launchChecklist: launchChecklist('empty'),
    ratingScore: null, ratingConfigScope: null, ratingWeights: null,
};

describe('DashboardHomeClient', () => {
    test('prioritizes pending applications over setup and hides the focus when processed', () => {
        const { rerender } = render(<DashboardHomeClient {...emptyProps} staffApplications={{ pending: 2 }} />);
        expect(screen.getByText('Заявки сотрудников · 2')).toBeTruthy();
        expect(screen.getByRole('link', { name: /Рассмотреть заявки/ }).getAttribute('href')).toBe('/dashboard/role-applications');
        expect(screen.queryByText('Сначала доведите кабинет до рабочего состояния')).toBeNull();
        rerender(<DashboardHomeClient {...emptyProps} staffApplications={{ pending: 0 }} />);
        expect(screen.queryByText('Заявки сотрудников · 2')).toBeNull();
        expect(screen.getByText('Сначала доведите кабинет до рабочего состояния')).toBeTruthy();
    });

    test('рендерит базовый dashboard summary и быстрые действия', () => {
        render(
            <DashboardHomeClient
                bizName="Kezek Studio"
                bizCity="Almaty"
                formattedDate="2026-03-22T00:00:00.000Z" timezone="Asia/Bishkek"
                bookingsToday={8}
                staffActive={4}
                servicesActive={12}
                branchesCount={2}
                needOnboarding={false}
                launchChecklist={launchChecklist('complete')}
                ratingScore={87.4}
                ratingConfigScope="biz"
                workIndexOpen
                ratingWeights={{
                    reviews: 30,
                    productivity: 25,
                    loyalty: 25,
                    discipline: 20,
                    windowDays: 30,
                }}
            />,
        );

        expect(screen.getByText('Kezek Studio')).toBeTruthy();
        expect(screen.getByText('Быстрые действия')).toBeTruthy();
        expect(screen.queryByText('Статус интеграций')).toBeNull();
        expect(
            screen
                .getAllByRole('link', { name: /Открыть календарь/i })
                .some((link) => link.getAttribute('href') === '/dashboard/bookings'),
        ).toBe(true);
        // The quick actions open the create forms, as in the app.
        expect(screen.getByRole('link', { name: /Добавить сотрудника/i }).getAttribute('href')).toBe('/dashboard/staff/new');
        expect(screen.getByRole('link', { name: /Добавить услугу/i }).getAttribute('href')).toBe('/dashboard/services/new');
        // With branches there is no «Добавить филиал»; with everything done there is no checklist.
        expect(screen.queryByRole('link', { name: /Добавить филиал/i })).toBeNull();
        expect(screen.queryByTestId('launch-checklist')).toBeNull();
        expect(screen.getByText('87.4')).toBeTruthy();
    });

    test('audit P2: no «Индекс работы» card while the business city has no open ranking', () => {
        render(<DashboardHomeClient {...emptyProps} ratingScore={87.4} workIndexOpen={false}
            ratingWeights={{ reviews: 30, productivity: 25, loyalty: 25, discipline: 20, windowDays: 30 }} />);
        expect(screen.queryByText('87.4')).toBeNull();
        expect(screen.queryByText('Индекс работы, видит только команда')).toBeNull();
    });

    test('an empty business: every launch step is a link, the focus leads to the first one', () => {
        render(<DashboardHomeClient {...emptyProps} bizName={null} />);

        expect(screen.getByText('Ваш бизнес в Kezek')).toBeTruthy();
        const checklist = screen.getByTestId('launch-checklist');
        expect(within(checklist).getByText('Запуск онлайн-записи')).toBeTruthy();
        expect(within(checklist).getByText('Сделано 0 из 7')).toBeTruthy();
        expect(within(checklist).queryByText('Готово')).toBeNull();
        const hrefs = within(checklist).getAllByRole('link').map((link) => link.getAttribute('href'));
        expect(hrefs).toEqual([
            '/dashboard/branches/new',
            '/dashboard/services/new',
            '/dashboard/staff/new',
            '/dashboard/services/new',
            '/dashboard/staff/new',
            '/dashboard/settings',
            '/cabinet/profile',
        ]);
        expect(within(checklist).getAllByText('Рекомендуем')).toHaveLength(2);
        // «Проверьте Календарь» is no longer a setup step.
        expect(screen.queryByText(/Проверьте «Календарь»/)).toBeNull();
        // The focus card explains and opens the first step.
        expect(screen.getByRole('link', { name: /Завершить настройку/ }).getAttribute('href')).toBe('/dashboard/branches/new');
        // While there is no branch, «Добавить филиал» is a quick action too.
        expect(screen.getAllByRole('link', { name: /Добавить филиал/i }).some((l) => l.getAttribute('href') === '/dashboard/branches/new')).toBe(true);
    });

    test('«Готово» once steps 1–5 are done; recommended steps stay listed', () => {
        render(<DashboardHomeClient {...emptyProps} branchesCount={1} staffActive={1} servicesActive={1}
            needOnboarding={false} launchChecklist={launchChecklist('ready')} />);

        const checklist = screen.getByTestId('launch-checklist');
        expect(within(checklist).getByText('Готово')).toBeTruthy();
        expect(within(checklist).getByText('Сделано 5 из 7')).toBeTruthy();
        expect(screen.getByTestId('launch-step-contacts').getAttribute('data-done')).toBe('false');
        expect(screen.getByTestId('launch-step-branch').getAttribute('data-done')).toBe('true');
        expect(screen.queryByText('Сначала доведите кабинет до рабочего состояния')).toBeNull();
    });

    test('«Я сам работаю мастером» only while the owner has no card', () => {
        const { rerender } = render(<DashboardHomeClient {...emptyProps} canAddSelfAsStaff />);
        expect(within(screen.getByTestId('launch-step-staff')).getByRole('button', { name: 'Я сам работаю мастером' })).toBeTruthy();
        rerender(<DashboardHomeClient {...emptyProps} canAddSelfAsStaff={false} />);
        expect(screen.queryByRole('button', { name: 'Я сам работаю мастером' })).toBeNull();
    });
});
