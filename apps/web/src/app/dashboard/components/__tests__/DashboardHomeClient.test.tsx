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
        const working = { ...emptyProps, branchesCount: 1, staffActive: 2, servicesActive: 1, launchChecklist: launchChecklist('newMaster') };
        rerender(<DashboardHomeClient {...working} staffApplications={{ pending: 2 }} />);
        expect(screen.queryByText('Следующий шаг запуска')).toBeNull();
        rerender(<DashboardHomeClient {...working} staffApplications={{ pending: 0 }} />);
        expect(screen.queryByText('Заявки сотрудников · 2')).toBeNull();
        expect(screen.getByText('Следующий шаг запуска')).toBeTruthy();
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
        // What the day needs stands first: today's bookings and a new one.
        expect(screen.getByRole('link', { name: /Брони сегодня.*в календаре записи/ }).getAttribute('href')).toBe('/dashboard/bookings');
        expect(screen.getByRole('link', { name: 'Новая запись' }).getAttribute('href')).toBe('/dashboard/bookings?new=1');
        // The quick actions open the create forms, as in the app.
        expect(screen.getByRole('link', { name: /Добавить сотрудника/i }).getAttribute('href')).toBe('/dashboard/staff/new');
        expect(screen.getByRole('link', { name: /Добавить услугу/i }).getAttribute('href')).toBe('/dashboard/services/new');
        // With everything done there is no checklist.
        expect(screen.queryByTestId('launch-checklist')).toBeNull();
        expect(screen.getByText('87.4')).toBeTruthy();
    });

    test('audit P2: no «Индекс работы» card while the business city has no open ranking', () => {
        render(<DashboardHomeClient {...emptyProps} ratingScore={87.4} workIndexOpen={false}
            ratingWeights={{ reviews: 30, productivity: 25, loyalty: 25, discipline: 20, windowDays: 30 }} />);
        expect(screen.queryByText('87.4')).toBeNull();
        expect(screen.queryByText('Индекс работы, видит только команда')).toBeNull();
    });

    test('an empty business: the launch steps stand first, every one is a link, nothing repeats them', () => {
        render(<DashboardHomeClient {...emptyProps} bizName={null} />);

        expect(screen.getByText('Ваш бизнес в Kezek')).toBeTruthy();
        // Nothing can be booked yet.
        expect(screen.queryByRole('link', { name: 'Новая запись' })).toBeNull();
        const checklist = screen.getByTestId('launch-checklist');
        expect(within(checklist).getByText('Запуск онлайн-записи')).toBeTruthy();
        expect(within(checklist).getByText('dashboard.launch.intro')).toBeTruthy();
        expect(within(checklist).getByText('Сделано 0 из 7')).toBeTruthy();
        expect(within(checklist).queryByText('Готово')).toBeNull();
        const hrefs = within(checklist).getAllByRole('link').map((link) => link.getAttribute('href'));
        expect(hrefs).toEqual([
            '/dashboard/branches/new',
            '/dashboard/services/new',
            '/dashboard/staff/new',
            '/dashboard/services/new',
            '/dashboard/staff/new',
            '/dashboard/settings#contacts',
            '/cabinet/profile',
        ]);
        expect(within(checklist).getAllByText('Рекомендуем')).toHaveLength(2);
        // «Проверьте Календарь» is no longer a setup step.
        expect(screen.queryByText(/Проверьте «Календарь»/)).toBeNull();
        // The steps come before the numbers and replace the focus card and the shortcuts to the same screens.
        expect(checklist.compareDocumentPosition(screen.getByRole('region', { name: 'Ключевые показатели' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.queryByRole('link', { name: /Завершить настройку/ })).toBeNull();
        expect(screen.queryByText('Быстрые действия')).toBeNull();
    });

    test('a working business with a new master without a schedule keeps «Новая запись» next to the open step', () => {
        render(<DashboardHomeClient {...emptyProps} branchesCount={1} staffActive={2} servicesActive={1} launchChecklist={launchChecklist('newMaster')} />);
        expect(screen.getByRole('link', { name: 'Новая запись' }).getAttribute('href')).toBe('/dashboard/bookings?new=1');
        expect(screen.getByTestId('launch-step-staffSchedule').getAttribute('data-done')).toBe('false');
        // Clients can book already: the steps do not promise that they will.
        expect(screen.getByText('dashboard.launch.introBookable')).toBeTruthy();
        expect(screen.queryByText('dashboard.launch.intro')).toBeNull();
        // The card of the day opens that step; the shortcuts stay.
        expect(screen.getByRole('link', { name: /Завершить настройку/ }).getAttribute('href')).toBe('/dashboard/staff/st2/schedule');
        expect(screen.getByText('Быстрые действия')).toBeTruthy();
    });

    test('«Готово» once steps 1–5 are done; recommended steps stay listed', () => {
        render(<DashboardHomeClient {...emptyProps} branchesCount={1} staffActive={1} servicesActive={1}
            needOnboarding={false} launchChecklist={launchChecklist('ready')} />);

        const checklist = screen.getByTestId('launch-checklist');
        expect(within(checklist).getByText('Готово')).toBeTruthy();
        expect(within(checklist).getByText('Сделано 5 из 7')).toBeTruthy();
        expect(screen.getByTestId('launch-step-contacts').getAttribute('data-done')).toBe('false');
        expect(screen.getByTestId('launch-step-branch').getAttribute('data-done')).toBe('true');
        expect(screen.queryByText('Следующий шаг запуска')).toBeNull();
    });

    test('«Я сам работаю мастером» only while the owner has no card', () => {
        const { rerender } = render(<DashboardHomeClient {...emptyProps} canAddSelfAsStaff />);
        expect(within(screen.getByTestId('launch-step-staff')).getByRole('button', { name: 'Я сам работаю мастером' })).toBeTruthy();
        rerender(<DashboardHomeClient {...emptyProps} canAddSelfAsStaff={false} />);
        expect(screen.queryByRole('button', { name: 'Я сам работаю мастером' })).toBeNull();
    });
});
