import {
    BUSINESS_SECTIONS, FEATURE_SWITCHES, SWITCHABLE_SECTIONS, featureSwitchRequest, financeOffBlocked, financeOffLines, hiddenSections,
    parseFinanceObligations, parseFinanceOffPeriods, parseSectionStates,
    parseSectionsSettings, resolveSections, sectionAcceptsNew, sectionSwitchedOn, sectionVisible,
} from './sections';

describe('resolveSections', () => {
    it('shows everything without rows, and when the rows could not be read', () => {
        for (const rows of [[], null]) {
            const states = resolveSections({ rows });
            expect(BUSINESS_SECTIONS.every((section) => states[section] === 'on' && sectionVisible(states, section))).toBe(true);
            expect(hiddenSections(states)).toEqual([]);
        }
    });

    // Every combination: deployment first, then the owner's switch (with what is still owed), then the tariff.
    for (const deployment of [true, false]) for (const isOn of [true, false, undefined]) for (const owed of [true, false]) for (const plan of [true, false]) {
        it(`deployment ${deployment}, row ${isOn}, owed ${owed}, plan ${plan}`, () => {
            const states = resolveSections({
                deployment: { visit_packages: deployment }, plan: { visit_packages: plan }, obligations: { visit_packages: owed },
                rows: isOn === undefined ? [] : [{ section: 'visit_packages', is_on: isOn }],
            });
            const expected = !deployment ? 'unavailable' : isOn === false ? (owed ? 'closing' : 'off') : plan ? 'on' : 'locked';
            expect(states.visit_packages).toBe(expected);
            expect(sectionVisible(states, 'visit_packages')).toBe(expected === 'on' || expected === 'locked' || expected === 'closing');
            expect(sectionAcceptsNew(states, 'visit_packages')).toBe(expected === 'on' || expected === 'locked');
            expect(sectionSwitchedOn(states.visit_packages)).toBe(expected !== 'off' && expected !== 'closing');
            expect(hiddenSections(states)).toEqual(expected === 'off' ? ['visit_packages'] : []);
            expect(states.supplies).toBe('on');
        });
    }

    it('ignores rows of sections it does not know', () => {
        expect(hiddenSections(resolveSections({ rows: [{ section: 'bookings', is_on: false }] }))).toEqual([]);
    });
});

describe('parseSectionStates', () => {
    it('reads an unknown or missing state as on', () => {
        const states = parseSectionStates({ supplies: 'off', reports: 'later', extra: 'off' });
        expect(states).toMatchObject({ supplies: 'off', reports: 'on', assistant: 'on' });
        expect(states).not.toHaveProperty('extra');
        expect(hiddenSections(parseSectionStates(undefined))).toEqual([]);
    });
});

describe('finance switched off', () => {
    const nothing = { open_shifts: [], debts: [], prepaid_packages: 0, prepaid_clients: 0, prepaid_visits: 0, certificates: 0, certificates_left: 0, advances: [], unfinished_visits: 0 };
    const t = (key: string) => ({
        'sections.financeOff.period': 'С {from} по {to} выключен.', 'sections.financeOff.day': '{from} выключен.', 'sections.financeOff.open': 'С {from} выключен.',
        'sections.financeOff.visits': 'Без сумм: {visits}.', 'sections.financeOff.package': 'По пакетам: {count} на {amount}.', 'sections.financeOff.whole': 'Сумм нет.',
    } as Record<string, string>)[key] ?? key;
    const lines = (off: Parameters<typeof financeOffLines>[0]) => financeOffLines(off, t, (day) => day.slice(8), (amount) => `${amount} сом`);
    const period = { from: '2026-12-03', to: '2026-12-17' as string | null, visits: 12, package_visits: 0, package_amount: 0 };

    it('is refused for an open shift, a debt or a prepaid package; a debt of the master and unfinished visits only warn', () => {
        expect(financeOffBlocked(null)).toBe(false);
        expect(financeOffBlocked({ ...nothing, advances: [{ staff_id: 's', name: 'А', amount: 5 }], unfinished_visits: 4 })).toBe(false);
        expect(financeOffBlocked({ ...nothing, open_shifts: [{ staff_id: 's', name: 'А', date: '2026-12-16' }] })).toBe(true);
        expect(financeOffBlocked({ ...nothing, debts: [{ staff_id: 's', name: 'А', is_active: false, amount: 1 }] })).toBe(true);
        expect(financeOffBlocked({ ...nothing, prepaid_packages: 1 })).toBe(true);
        expect(financeOffBlocked({ ...nothing, certificates: 1, certificates_left: 500 })).toBe(true);
    });

    it('an unreadable answer is null, not «nothing is owed» or «finance was on»', () => {
        expect(parseFinanceObligations(nothing)).toEqual(nothing);
        expect(parseFinanceObligations({ ...nothing, debts: null })).toBeNull();
        expect(parseFinanceObligations(undefined)).toBeNull();
        expect(parseFinanceOffPeriods({ ok: false })).toBeNull();
        expect(parseFinanceOffPeriods({ off_now: true, whole: true, periods: [period, { from: 'x' }] })).toEqual({ off_now: true, whole: true, periods: [period] });
    });

    it('names the days, the visits and the package money; says nothing when finance was on', () => {
        expect(lines({ off_now: false, whole: false, periods: [] })).toEqual([]);
        expect(lines({ off_now: false, whole: false, periods: [period] })).toEqual(['С 03 по 17 выключен. Без сумм: 12.']);
        expect(lines({ off_now: true, whole: true, periods: [{ ...period, to: null, package_visits: 1, package_amount: 500 }] }).join(' '))
            .toBe('С 03 выключен. Без сумм: 12. По пакетам: 1 на 500 сом. Сумм нет.');
        expect(lines({ off_now: false, whole: false, periods: [{ ...period, to: '2026-12-03', visits: 0 }] })).toEqual(['03 выключен.']);
    });
});

describe('features with their own switch', () => {
    it('never share a name with a section: there is no second flag', () => {
        expect(FEATURE_SWITCHES.filter((key) => (BUSINESS_SECTIONS as readonly string[]).includes(key))).toEqual([]);
        expect(SWITCHABLE_SECTIONS.every((key) => (BUSINESS_SECTIONS as readonly string[]).includes(key))).toBe(true);
    });

    it('change through the route each feature already has', () => {
        expect(FEATURE_SWITCHES.map((key) => featureSwitchRequest(key, true))).toEqual([
            { path: '/api/dashboard/contact-settings', method: 'POST', body: { walkInQueue: { mode: 'staff' } } },
            { path: '/api/dashboard/days-off/settings', method: 'PUT', body: { enabled: true } },
            { path: '/api/dashboard/client-assistant', method: 'POST', body: { enabled: true } },
            { path: '/api/dashboard/client-assistant', method: 'POST', body: { whatsapp_enabled: true } },
            { path: '/api/dashboard/client-assistant', method: 'POST', body: { telegram_enabled: true } },
            { path: '/api/dashboard/contact-settings', method: 'POST', body: { reviewRequests: true } },
            { path: '/api/dashboard/return-reminders', method: 'PUT', body: { enabled: true } },
            { path: '/api/dashboard/weekly-digest', method: 'PUT', body: { email_enabled: true } },
            { path: '/api/dashboard/weekly-digest', method: 'PUT', body: { push_enabled: true } },
            { path: '/api/dashboard/contact-settings', method: 'POST', body: { rankingOptOut: false } },
        ]);
        expect(featureSwitchRequest('walk_in_queue', 'clients').body).toEqual({ walkInQueue: { mode: 'clients' } });
        expect(featureSwitchRequest('rankings', false).body).toEqual({ rankingOptOut: true });
    });
});

describe('parseSectionsSettings', () => {
    it('drops sections and switches this version does not know', () => {
        expect(parseSectionsSettings({
            sections: [{ key: 'supplies', state: 'off' }, { key: 'bookings', state: 'on' }],
            features: [{ key: 'rankings', on: true }, { key: 'future', on: true }],
        })).toEqual({
            sections: [{ key: 'supplies', state: 'off' }],
            features: [{ key: 'rankings', on: true }], supplies_pending: null, obligations: null, finance: null,
        });
        const held = { packages: 4, package_clients: 3, package_visits: 11, promotions: 2, promotion_bookings: 5, certificates: 2, certificates_left: 3200 };
        expect(parseSectionsSettings({ sections: [], features: [], obligations: held })?.obligations).toEqual(held);
        expect(parseSectionsSettings({ sections: [], features: [], obligations: { packages: 'many' } })?.obligations).toBeNull();
        expect(parseSectionsSettings({ ok: true })).toBeNull();
        expect(parseSectionsSettings(null)).toBeNull();
    });
});
