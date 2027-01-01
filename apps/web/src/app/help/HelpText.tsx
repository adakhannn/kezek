import type { HelpLocale, HelpPart } from '@shared-client/help';
import { Fragment } from 'react';

const QUOTES: Record<HelpLocale, readonly [string, string]> = { ru: ['«', '»'], ky: ['«', '»'], en: ['“', '”'] };

/** A line of a guide: the words of a button stand out, in the quotes of the language. */
export function HelpText({ parts, locale }: { parts: HelpPart[]; locale: HelpLocale }) {
    const [open, close] = QUOTES[locale];
    return parts.map(({ text, label }, index) => (
        <Fragment key={index}>
            {label ? <b className="font-semibold text-[var(--free)] print:text-black">{open}{text}{close}</b> : text}
        </Fragment>
    ));
}
