import { HELP_APP_ROLES, HELP_CHAPTERS, HELP_LABELS, HELP_ROLES, helpGuide, helpLabelsOf, helpTexts, isHelpRole, type HelpLine, type HelpPlace, type HelpRole } from './help';

const LOCALES = ['ru', 'ky', 'en'] as const;
const PLACES = ['site', 'app'] as const;
const inPlace = (line: HelpLine | undefined, place: HelpPlace) => (typeof line === 'string' ? line : line?.[place]) ?? null;
/** What must be the same in every language: the topics, their steps, where a step is shown and which buttons it names. */
const shape = (locale: (typeof LOCALES)[number], role: HelpRole) => {
    const { lead, topics, chapters, gives, plan } = helpTexts(locale)[role];
    const lineShape = (line: HelpLine | undefined) => PLACES.map((place) => { const text = inPlace(line, place); return text === null ? null : helpLabelsOf(text).sort(); });
    return { lead: lineShape(lead), chapters: Object.keys(chapters), points: [gives, plan].map((points) => points?.items.length ?? 0), topics: topics.map(({ id, steps, note, more }) => ({ id, steps: steps.map(lineShape), note: lineShape(note), more })) };
};

it.each(HELP_ROLES)('the guide «%s» says the same in Russian, Kyrgyz and English', (role) => {
    const russian = shape('ru', role);
    expect(shape('ky', role)).toEqual(russian);
    expect(shape('en', role)).toEqual(russian);
    expect(new Set(russian.topics.map(({ id }) => id)).size).toBe(russian.topics.length);
});

it.each(HELP_ROLES)('every topic of the guide «%s» stands in one chapter, and every chapter has a name', (role) => {
    const { chapters, topics } = helpTexts('ru')[role];
    expect(HELP_CHAPTERS[role].flatMap(([, ids]) => ids).sort()).toEqual(topics.map(({ id }) => id).sort());
    expect(HELP_CHAPTERS[role].map(([id]) => id).sort()).toEqual(Object.keys(chapters).sort());
});

it('names only buttons that exist in the place where the line is shown, and every known button is used', () => {
    const labels = HELP_LABELS as Record<string, { site?: string; app?: string }>;
    const used = new Set<string>();
    const wrong: string[] = [];
    for (const role of HELP_ROLES) {
        const { lead, topics } = helpTexts('ru')[role];
        for (const place of PLACES) {
            // The two guides the app does not show may name buttons of the site only.
            if (place === 'app' && !(HELP_APP_ROLES as readonly string[]).includes(role)) continue;
            for (const line of [lead, ...topics.flatMap(({ steps, note }) => [...steps, note])]) {
                for (const name of helpLabelsOf(inPlace(line, place) ?? '')) {
                    used.add(name);
                    if (!labels[name]?.[place]) wrong.push(`${role} ${place}: ${name}`);
                }
            }
        }
    }
    expect(wrong).toEqual([]);
    expect(Object.keys(labels).filter((name) => !used.has(name))).toEqual([]);
});

it('puts the words of the button of that place into the step and marks them', () => {
    const textOf = (key: string) => `<${key}>`;
    const site = helpGuide('client', 'ru', 'site', textOf);
    const app = helpGuide('client', 'ru', 'app', textOf);
    const topicsOf = ({ chapters }: typeof site) => chapters.flatMap(({ topics }) => topics);
    const labels = (guide: typeof site) => topicsOf(guide).find(({ id }) => id === 'book')!.steps.flat().filter(({ label }) => label).map(({ text }) => text);
    expect(labels(site)).toContain('<booking.flow.book>');
    expect(labels(app)).toContain('<booking.book>');
    // A booking without an account exists on the site only: the app leaves the whole topic out.
    expect(topicsOf(site).some(({ id }) => id === 'guest')).toBe(true);
    expect(topicsOf(app).some(({ id }) => id === 'guest')).toBe(false);
    for (const guide of [site, app]) expect(JSON.stringify(guide)).not.toMatch(/\{\w+\}/);
});

it('speaks of Kelchi and of no tickets or numbers', () => {
    for (const locale of LOCALES) expect(JSON.stringify(helpTexts(locale))).not.toMatch(/kezek|талон|ticket/i);
});

it('knows the roles by their address', () => {
    expect(isHelpRole('owner')).toBe(true);
    expect(isHelpRole('manager')).toBe(false);
});
