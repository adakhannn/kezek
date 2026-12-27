/** W-001: the tint is already in the server HTML, so a returning client sees no flash of another look. */
import { renderToStaticMarkup } from 'react-dom/server';

import { AudienceSwitch } from '@/app/_components/AudienceControls';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));

const markup = (side: 'women' | 'men' | null) => renderToStaticMarkup(<AudienceSwitch value={side} onChange={() => undefined} />);

test.each(['women', 'men'] as const)('%s: the switch of the map and of a business page arrives tinted', (side) => {
    expect(markup(side).match(/data-audience-tint="(women|men)"/g)).toEqual([`data-audience-tint="${side}"`]);
});

test('no side: nothing is tinted', () => {
    expect(markup(null)).not.toContain('data-audience-tint');
});
