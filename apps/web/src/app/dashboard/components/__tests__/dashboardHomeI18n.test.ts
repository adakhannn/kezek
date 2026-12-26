import { dashboardEn } from '@/app/_components/i18n/dictionaries/dashboard.en';
import { dashboardKy } from '@/app/_components/i18n/dictionaries/dashboard.ky';
import { dashboardRu } from '@/app/_components/i18n/dictionaries/dashboard.ru';

import { getDashboardHomeViewModel } from '../home/dashboardHomeViewModel';
import { launchStepText } from '../home/launchTexts';

import { launchChecklist } from './launchFixture';

const props = {
    bizName: 'Kelchi Studio',
    bizCity: 'Osh',
    formattedDate: '2026-07-31T00:00:00.000Z',
    timezone: 'Asia/Bishkek',
    bookingsToday: 0,
    staffActive: 0,
    servicesActive: 0,
    branchesCount: 0,
    needOnboarding: true,
    bizId: 'biz-1',
    hadClients: true,
    reportsVisible: false,
    launchChecklist: launchChecklist('empty'),
    ratingScore: null,
    ratingConfigScope: null,
    ratingWeights: null,
} as const;

/** Clients can book already, one more master has no schedule yet. */
const working = { ...props, branchesCount: 1, staffActive: 2, servicesActive: 1, launchChecklist: launchChecklist('newMaster') };

function translator(dictionary: Record<string, string>) {
    return (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
}

/** Every step in words, of an empty business and of one with something left. */
const stepTexts = (dictionary: Record<string, string>) => [launchChecklist('empty'), launchChecklist('newMaster')]
    .flatMap((checklist) => checklist.steps.map((step) => launchStepText(step, translator(dictionary))));

describe('dashboard home localization', () => {
    test('English view model has no Russian fallback strings', () => {
        const viewModels = [props, working, { ...working, needOnboarding: false }, { ...working, needOnboarding: false, bookingsToday: 3 }]
            .map((state) => getDashboardHomeViewModel(state, 'en', translator(dashboardEn)));
        const visibleStrings = viewModels.flatMap((viewModel) => [
            viewModel.primaryFocus?.title,
            viewModel.primaryFocus?.description,
            viewModel.primaryFocus?.ctaLabel,
            ...viewModel.metricCards.flatMap((card) => [card.title, card.hint, card.actionLabel]),
            ...viewModel.quickActions.flatMap((action) => [action.title, action.hint]),
        ]).concat(stepTexts(dashboardEn).flatMap(({ title, hint, action }) => [title, hint.replace('Бекзат', ''), action]));

        expect(visibleStrings.join(' ')).not.toMatch(/[А-Яа-яЁё]/);
        // An empty business has its launch steps instead of the card.
        expect(viewModels.map((viewModel) => viewModel.primaryFocus?.title)).toEqual([
            undefined, 'No bookings today', 'No bookings today', 'You have bookings today',
        ]);
    });

    test('Kyrgyz and Russian dictionaries contain every dashboard home key', () => {
        const ky = getDashboardHomeViewModel(working, 'ky', translator(dashboardKy));
        const ru = getDashboardHomeViewModel(working, 'ru', translator(dashboardRu));

        expect(ky.quickActions.map((action) => action.title)).toEqual([
            'Календарды ачуу', 'Кызматкерди кошуу', 'Кызматты кошуу', 'Кызматтарды ыйгаруу',
        ]);
        expect(ru.primaryFocus?.ctaLabel).toBe('Проверить услуги');
        expect(stepTexts(dashboardRu).slice(0, 7).map((step) => step.title)).toEqual([
            'Филиал и часы работы', 'Услуги', 'Мастера', 'Кто какие услуги делает', 'График мастеров',
            'Контакты бизнеса', 'Где получать новые записи',
        ]);
        // Every step has its words: a missing key would show as the key.
        for (const dictionary of [dashboardRu, dashboardKy, dashboardEn]) {
            expect(stepTexts(dictionary).flatMap((step) => Object.values(step)).join(' ')).not.toMatch(/dashboard\.launch/);
        }
        expect(stepTexts(dashboardKy).map((step) => `${step.hint} ${step.action}`).join(' ')).not.toMatch(/[ЁёЩщЪъ]/);
    });

    test('Kyrgyz date is Kyrgyz without relying on browser ICU data', () => {
        // Midday UTC keeps the calendar day the same in every test-runner time zone.
        const friday = { ...props, formattedDate: '2026-11-20T12:00:00.000Z' };

        expect(getDashboardHomeViewModel(friday, 'ky', translator(dashboardKy)).formattedDateLocalized)
            .toBe('20-ноябрь, жума');
        expect(getDashboardHomeViewModel(friday, 'ru', translator(dashboardRu)).formattedDateLocalized)
            .toBe('пятница, 20 ноября');
        expect(getDashboardHomeViewModel(friday, 'en', translator(dashboardEn)).formattedDateLocalized)
            .toBe('Friday, November 20');
    });

    test('after midnight in Bishkek the date is the new day, also on a server in UTC', () => {
        const night = { ...props, formattedDate: '2026-12-16T23:16:00.000Z' };

        expect(getDashboardHomeViewModel(night, 'ru', translator(dashboardRu)).formattedDateLocalized).toBe('четверг, 17 декабря');
        expect(getDashboardHomeViewModel(night, 'ky', translator(dashboardKy)).formattedDateLocalized).toBe('17-декабрь, бейшемби');
        expect(getDashboardHomeViewModel({ ...night, timezone: 'UTC' }, 'ru', translator(dashboardRu)).formattedDateLocalized).toBe('среда, 16 декабря');
    });
});
