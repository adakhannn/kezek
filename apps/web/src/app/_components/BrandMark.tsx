import { clsx } from 'clsx';

/**
 * The mark of Kelchi: a sign on a nail, whose letter K winks and smiles. The same drawing as docs/brand/sign-on-*.svg and
 * logo-on-*.svg, written into the page so that it needs no request and follows the theme: the strings and the nail take
 * --brand-line, the word takes the colour of the text around it. The rules of the mark: docs/brand/README.md.
 */
const STRINGS = 'M129 199L256 86L355 175';
const FACE = 'M192 222V308M320 222L258 265L320 308M163 354A106 106 0 0 0 349 354';
/** «Kelchi» in Geist Bold, as outlines. */
const WORD =
    'M74 0L74 -710L226 -710L226 -400L484 -710L661 -710L400 -397L677 0L504 0L300 -295L226 -209L226 0L74 0ZM912 12C857 12 809 1 769 -22C729 -45 697 -78 675 -120C653 -162 642 -211 642 -268C642 -325 653 -374 675 -415C697 -457 729 -490 769 -513C809 -536 856 -548 911 -548C964 -548 1010 -536 1050 -513C1089 -490 1119 -456 1141 -413C1163 -370 1174 -318 1174 -258L1174 -228L797 -228C799 -185 810 -154 831 -133C852 -112 880 -102 915 -102C940 -102 961 -107 978 -118C995 -129 1007 -145 1015 -167L1166 -158C1152 -105 1122 -63 1077 -33C1031 -3 976 12 912 12ZM797 -320L1020 -320C1018 -359 1007 -389 987 -408C967 -427 942 -437 911 -437C879 -437 853 -427 833 -406C813 -386 801 -357 797 -320ZM1381 0C1337 0 1302 -11 1278 -33C1253 -55 1241 -91 1241 -140L1241 -710L1391 -710L1391 -156C1391 -140 1394 -129 1402 -122C1409 -115 1420 -112 1434 -112L1470 -112L1470 0L1381 0ZM1757 12C1702 12 1655 1 1614 -22C1573 -45 1542 -78 1519 -120C1496 -162 1485 -211 1485 -268C1485 -325 1496 -374 1519 -415C1542 -457 1573 -490 1614 -513C1655 -536 1702 -548 1757 -548C1804 -548 1847 -540 1885 -523C1922 -506 1953 -482 1976 -451C1999 -420 2014 -382 2019 -338L1864 -331C1859 -364 1848 -389 1829 -406C1810 -423 1786 -432 1757 -432C1720 -432 1691 -418 1670 -389C1649 -360 1639 -320 1639 -268C1639 -216 1649 -175 1670 -146C1691 -117 1720 -103 1757 -103C1786 -103 1810 -112 1829 -129C1848 -147 1860 -174 1864 -210L2019 -204C2014 -160 2001 -122 1978 -89C1955 -57 1924 -32 1887 -14C1849 3 1806 12 1757 12ZM2072 0L2072 -710L2222 -710L2222 -411L2202 -411C2207 -442 2218 -468 2233 -488C2249 -508 2269 -523 2292 -533C2316 -543 2342 -548 2370 -548C2410 -548 2443 -539 2470 -522C2497 -505 2517 -481 2530 -450C2544 -419 2551 -384 2551 -345L2551 0L2401 0L2401 -309C2401 -349 2395 -379 2382 -399C2370 -419 2349 -429 2320 -429C2289 -429 2265 -419 2248 -398C2231 -377 2222 -346 2222 -305L2222 0L2072 0ZM2647 0L2647 -536L2796 -536L2797 0L2647 0ZM2644 -602L2644 -722L2799 -722L2799 -602L2644 -602Z';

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
