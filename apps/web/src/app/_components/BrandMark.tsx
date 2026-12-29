import { clsx } from 'clsx';

import { FACE, STRINGS, WORD } from '@/lib/brandMarkPaths';

/**
 * The mark of Kelchi: a sign on a nail, whose letter K winks and smiles. The same drawing as docs/brand/sign-on-*.svg and
 * logo-on-*.svg, written into the page so that it needs no request and follows the theme: the strings and the nail take
 * --brand-line, the word takes the colour of the text around it. The rules of the mark: docs/brand/README.md.
 */
const SIGN_BOX = '56 40 404 440';

function Sign() {
    return (
        <g className="kz-sign">
            <path d={STRINGS} fill="none" stroke="var(--brand-line)" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" />
            <g transform="rotate(-6 256 318)">
                <rect x="71" y="178" width="370" height="280" rx="62" fill="#ffb547" />
                <path d={FACE} fill="none" stroke="#3f1a8f" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
            </g>
            <circle cx="256" cy="86" r="31" fill="var(--brand-line)" />
        </g>
    );
}

/** The sign alone, above a title: it sways once when it appears. Decorative, the title next to it names the page. */
export function BrandSign({ className }: { className?: string }) {
    return (
        <svg viewBox={SIGN_BOX} aria-hidden="true" className={clsx('kz-sign-greets h-14 w-auto overflow-visible', className)} data-testid="brand-sign">
            <Sign />
        </svg>
    );
}

/** The face of the sign without the sign, in the colour of the text around it: next to words on the amber invitation of the home page. */
export function BrandFace({ className }: { className?: string }) {
    return (
        <svg viewBox="140 200 232 230" aria-hidden="true" className={className}>
            <path d={FACE} fill="none" stroke="currentColor" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

/** The sign and the word, 157 × 48. It sways while a pointer is on the link around it. */
export function BrandLogo({ className, testId }: { className?: string; testId?: string }) {
    return (
        <svg viewBox="0 0 157 48" aria-hidden="true" className={clsx('w-auto overflow-visible', className)} data-testid={testId}>
            <svg width="44" height="48" viewBox={SIGN_BOX} overflow="visible">
                <Sign />
            </svg>
            <svg x="55" y="10.4" width="101.4" height="27.5" viewBox="40 -735 2800 760">
                <path d={WORD} fill="currentColor" />
            </svg>
        </svg>
    );
}
