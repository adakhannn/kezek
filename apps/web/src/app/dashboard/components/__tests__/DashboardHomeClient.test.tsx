/**
 * @jest-environment jsdom
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';

import { DashboardHomeClient } from '../DashboardHomeClient';
import { isLaunching } from '../launchMode';

import { launchChecklist } from './launchFixture';

import { ru } from '@/app/_components/i18n/dictionaries';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({
        locale: 'ru' as const,
        t: (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key,
    }),
}));

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

/** A business of a year ago whose setup came apart: it had clients, so its numbers stay on the page. */
const emptyProps = {
    bizId: 'biz-1', hadClients: true, reportsVisible: false,
    bizName: 'Business', bizCity: null, formattedDate: '2026-09-17T00:00:00Z', timezone: 'Asia/Bishkek',
    bookingsToday: 0, staffActive: 0, servicesActive: 0, branchesCount: 0,
    needOnboarding: true, launchChecklist: launchChecklist('empty'),
    ratingScore: null, ratingConfigScope: null, ratingWeights: null,
};

describe('DashboardHomeClient', () => {
    test('prioritizes pending applications over the day and hides them when processed', () => {
        const { rerender } = render(<DashboardHomeClient {...emptyProps} staffApplications={{ pending: 2 }} />);
        expect(screen.getByText('Заявки сотрудников · 2')).toBeTruthy();
        expect(screen.getByRole('link', { name: /Рассмотреть заявки/ }).getAttribute('href')).toBe('/dashboard/role-applications');
        const working = { ...emptyProps, branchesCount: 1, staffActive: 2, servicesActive: 1, launchChecklist: launchChecklist('newMaster') };
        rerender(<DashboardHomeClient {...working} staffApplications={{ pending: 2 }} />);
        expect(screen.queryByText('На сегодня записей нет')).toBeNull();
        rerender(<DashboardHomeClient {...working} staffApplications={{ pending: 0 }} />);
        expect(screen.queryByText('Заявки сотрудников · 2')).toBeNull();
        expect(screen.getByText('На сегодня записей нет')).toBeTruthy();
    });

    test('рендерит базовый dashboard summary и быстрые действия', () => {
        render(
            <DashboardHomeClient
                bizName="Kelchi Studio"
                bizCity="Almaty"
                formattedDate="2026-03-22T00:00:00.000Z" timezone="Asia/Bishkek"
                bookingsToday={8}
                staffActive={4}
                servicesActive={12}
                branchesCount={2}
                needOnboarding={false}
                bizId="biz-1"
                hadClients
                reportsVisible={false}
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

        expect(screen.getByText('Kelchi Studio')).toBeTruthy();
        expect(screen.getByText('Быстрые действия')).toBeTruthy();
        expect(screen.queryByText('Статус интеграций')).toBeNull();
        expect(
            screen
                .getAllByRole('link', { name: /Открыть календарь/i })
                .some((link) => link.getAttribute('href') === '/dashboard/bookings'),
        ).toBe(true);
        // What the day needs stands first: today's bookings and a new one.
        expect(screen.getByRole('link', { name: /Записи сегодня.*в календаре записи/ }).getAttribute('href')).toBe('/dashboard/bookings');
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

    describe('before the first client', () => {
        const fresh = { ...emptyProps, hadClients: false };

        test('a new business sees its three steps and nothing else: one is open, the others wait in a line', () => {
            render(<DashboardHomeClient {...fresh} bizName={null} bookingLink="https://kelchi.kg/b/salon/booking" canAddSelfAsStaff />);

            expect(screen.getByRole('heading', { level: 1, name: 'Ваш бизнес в Kelchi' })).toBeTruthy();
            const checklist = screen.getByTestId('launch-checklist');
            expect(checklist.getAttribute('data-stage')).toBe('setup');
            expect(within(checklist).getByText('Сделано 0 из 3')).toBeTruthy();
            const hrefs = within(checklist).getAllByRole('link').map((link) => link.getAttribute('href'));
            // The guide to these very steps, then the steps.
            expect(hrefs).toEqual(['/help/owner#launch', '/dashboard/branches/new', '/dashboard/services/new', '/dashboard/staff/new']);
            expect(within(screen.getByTestId('launch-step-branch')).getByRole('link', { name: 'Добавить филиал' })).toBeTruthy();
            // The hint and the button belong to the step that can be done now.
            expect(within(checklist).queryByText('Добавьте хотя бы одну услугу с ценой и длительностью.')).toBeNull();
            // No zeros, no link that does not work yet, no booking that cannot be made.
            expect(screen.queryByRole('region', { name: 'Ключевые показатели' })).toBeNull();
            expect(screen.queryByTestId('booking-link-card')).toBeNull();
            expect(screen.queryByRole('link', { name: 'Новая запись' })).toBeNull();
            expect(screen.queryByText('Быстрые действия')).toBeNull();
            // «Я тоже работаю мастером» waits for its step.
            expect(screen.queryByTestId('self-staff-button')).toBeNull();
            // The guide of the cabinet goes with the owner from here.
            expect(isLaunching('biz-1')).toBe(true);
        });

        test('the step about the masters offers the owner to add themself', () => {
            const { rerender } = render(<DashboardHomeClient {...fresh} launchChecklist={launchChecklist('noStaff')} canAddSelfAsStaff />);
            expect(screen.getByText('Сделано 2 из 3')).toBeTruthy();
            const step = screen.getByTestId('launch-step-staff');
            expect(within(step).getByRole('button', { name: 'Я тоже работаю мастером' })).toBeTruthy();
            expect(within(step).getByRole('link', { name: 'Добавить мастера' }).getAttribute('href')).toBe('/dashboard/staff/new');
            expect(screen.getByTestId('launch-step-branch').getAttribute('data-done')).toBe('true');
            rerender(<DashboardHomeClient {...fresh} launchChecklist={launchChecklist('noStaff')} canAddSelfAsStaff={false} />);
            expect(screen.queryByRole('button', { name: 'Я тоже работаю мастером' })).toBeNull();
        });

        test('clients can book: the link to send them opens the page, what is recommended follows', () => {
            render(<DashboardHomeClient {...fresh} launchChecklist={launchChecklist('ready')} bookingLink="https://kelchi.kg/b/salon/booking" />);

            const card = screen.getByTestId('booking-link-card');
            expect(within(card).getByText('Готово! Клиенты могут записаться')).toBeTruthy();
            expect(within(card).getByRole('link', { name: 'Открыть страницу' }).getAttribute('href')).toBe('https://kelchi.kg/b/salon/booking');
            const checklist = screen.getByTestId('launch-checklist');
            expect(checklist.getAttribute('data-stage')).toBe('advice');
            expect(within(checklist).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
                '/dashboard/settings#contacts', '/cabinet/profile#telegram-connection',
            ]);
            expect(card.compareDocumentPosition(checklist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            // The owner may write down the first client themself.
            expect(screen.getByRole('link', { name: 'Новая запись' }).getAttribute('href')).toBe('/dashboard/bookings?new=1');
            expect(screen.getByText('Быстрые действия')).toBeTruthy();
            expect(screen.queryByText('На сегодня записей нет')).toBeNull();
            expect(isLaunching('biz-1')).toBe(false);
        });

        test('people who ask to join the team are not hidden behind the steps', () => {
            render(<DashboardHomeClient {...fresh} staffApplications={{ pending: 1 }} />);
            expect(screen.getByRole('link', { name: /Рассмотреть заявки/ })).toBeTruthy();
        });
    });

    test('a business that had clients keeps its numbers under the steps when nobody can be booked any more', () => {
        render(<DashboardHomeClient {...emptyProps} />);
        const checklist = screen.getByTestId('launch-checklist');
        expect(checklist.compareDocumentPosition(screen.getByRole('region', { name: 'Ключевые показатели' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Nothing can be booked: the steps replace the shortcuts to the same screens.
        expect(screen.queryByRole('link', { name: 'Новая запись' })).toBeNull();
        expect(screen.queryByText('Быстрые действия')).toBeNull();
    });

    test('a working business with a new master without a schedule: only that step, and «Новая запись» stays', () => {
        render(<DashboardHomeClient {...emptyProps} branchesCount={1} staffActive={2} servicesActive={1} launchChecklist={launchChecklist('newMaster')} />);
        expect(screen.getByRole('link', { name: 'Новая запись' }).getAttribute('href')).toBe('/dashboard/bookings?new=1');
        const checklist = screen.getByTestId('launch-checklist');
        expect(checklist.getAttribute('data-stage')).toBe('fix');
        expect(within(checklist).getByText('Клиенты уже могут записаться, но доступно не всё.')).toBeTruthy();
        expect(within(checklist).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/dashboard/staff/st2/schedule']);
        expect(within(checklist).getByText('Мастеров без графика: 1. Без графика к мастеру нельзя записаться.')).toBeTruthy();
        expect(screen.getByText('Быстрые действия')).toBeTruthy();
    });

    test('once steps 1–5 are done only the recommended ones are left', () => {
        render(<DashboardHomeClient {...emptyProps} branchesCount={1} staffActive={1} servicesActive={1}
            needOnboarding={false} launchChecklist={launchChecklist('ready')} />);

        const checklist = screen.getByTestId('launch-checklist');
        expect(within(checklist).getByText('Рекомендуем сделать')).toBeTruthy();
        expect(screen.getByTestId('launch-step-contacts').getAttribute('data-done')).toBe('false');
        expect(screen.queryByTestId('launch-step-branch')).toBeNull();
    });
});
