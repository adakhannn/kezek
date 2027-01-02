import { POSTER_LINES } from '@shared-client/shareTexts';

import { FACE, STRINGS, WORD } from '@/lib/brandMarkPaths';

/**
 * The sheets to print that lead a client to the booking page: a large one for the door and the counter, and four small ones on a sheet for
 * the mirrors and the desks. Drawn by the browser of whoever prints them, so the server has nothing to draw and nothing to keep. The words
 * on them are for the clients, in Russian and Kyrgyz, whatever language the owner works in. The sign and the colours: docs/brand/README.md.
 *
 * Both sheets are A4 with 10 pixels in a millimetre: sharp in print, and a phone still has the memory for it.
 */
export const SHEET = { width: 2100, height: 2970 } as const;

export type PosterKind = 'large' | 'small';

export type PosterWords = {
    /** What the sheet is about: the business, or the master whose link it is. */
    name: string;
    /** Under the name: the branch of the business, or the business of the master. */
    place: string | null;
    /** The page of the business in letters, for those who type it. */
    address: string;
    /** What the sheet asks for, if not for a booking. */
    lines?: { ru: string; ky: string };
};

/** The code as qrcode.react draws it: how many dots are in a row, and the dots as an SVG path in units of one dot. */
export type PosterCode = { dots: number; path: string };

export const VIOLET = '#6d35d0';
export const AMBER = '#ffb547';
export const DEEP = '#3f1a8f';
export const WHITE = '#ffffff';
/** A camera needs four empty dots around the code. */
const QUIET_ZONE = 4;
/** From one line to the next, in letter sizes. */
export const LINE = 1.1;

// ---------- the size of the words ----------

/** The room for a text and the size its letters may have, in pixels. */
export type TextBox = { width: number; height: number; lines: number; largest: number; smallest: number };

/** Every way to put the words into so many lines. */
function splits(words: string[], lines: number): string[][] {
    if (lines === 1) return [[words.join(' ')]];
    return Array.from({ length: words.length - lines + 1 }, (_, index) => index + 1).flatMap((count) =>
        splits(words.slice(count), lines - 1).map((rest) => [words.slice(0, count).join(' '), ...rest]));
}

function withoutEnd(text: string, fits: (text: string) => boolean): string {
    const letters = [...text];
    let short = text;
    while (letters.length > 1 && !fits(short)) {
        letters.pop();
        short = `${letters.join('').trimEnd()}…`;
    }
    return short;
}

/** Line after line, as many words as fit; what is left over in the last one loses its end. */
function fill(words: string[], lines: number, fits: (text: string) => boolean): string[] {
    const written: string[] = [];
    let rest = words;
    while (rest.length) {
        let count = 1;
        if (written.length === lines - 1) count = rest.length;
        else while (count < rest.length && fits(rest.slice(0, count + 1).join(' '))) count += 1;
        written.push(withoutEnd(rest.slice(0, count).join(' '), fits));
        rest = rest.slice(count);
    }
    return written;
}

/** The text as large as the box allows, in lines of a similar length. `widthOf` measures in letter sizes. */
export function fitText(widthOf: (text: string) => number, text: string, box: TextBox): { lines: string[]; size: number } {
    const words = text.trim().split(/\s+/);
    const longest = (lines: string[]) => Math.max(...lines.map(widthOf));
    const ways = Array.from({ length: Math.min(box.lines, words.length) }, (_, index) => {
        const lines = splits(words, index + 1).reduce((best, way) => (longest(way) < longest(best) ? way : best));
        return { lines, size: Math.floor(Math.min(box.largest, box.height / (lines.length * LINE), box.width / longest(lines))) };
    });
    const largest = Math.max(...ways.map((way) => way.size));
    if (largest < box.smallest) {
        const room = Math.max(1, Math.min(box.lines, Math.floor(box.height / (box.smallest * LINE))));
        return { lines: fill(words, room, (line) => widthOf(line) * box.smallest <= box.width), size: box.smallest };
    }
    // The fewer lines the better, while the letters stay almost as large.
    return ways.find((way) => way.size >= largest * 0.75)!;
}

// ---------- the pen ----------

export type Pen = { context: CanvasRenderingContext2D; family: string };
export type Ink = { weight: number; colour: string };

export function setFont({ context, family }: Pen, size: number, weight: number) {
    context.font = `${weight} ${size}px ${family}`;
    // Bold lines are set a little closer, like the headings of the site. Older browsers leave them as they are.
    if ('letterSpacing' in context) context.letterSpacing = `${weight >= 700 ? -0.02 * size : 0}px`;
}

/** The text in the middle of `x`, its lines around the middle of the height they have. */
export function write(pen: Pen, text: string, x: number, middle: number, box: TextBox, { weight, colour }: Ink) {
    const { context } = pen;
    setFont(pen, 100, weight);
    const { lines, size } = fitText((line) => context.measureText(line).width / 100, text, box);
    setFont(pen, size, weight);
    context.fillStyle = colour;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    // The middle of the letters is about a third of their size above the line they stand on.
    const first = middle + size * 0.35 - ((lines.length - 1) * size * LINE) / 2;
    lines.forEach((line, index) => context.fillText(line, x, first + index * size * LINE));
}

export const line = (width: number, largest: number, smallest: number): TextBox => ({ width, height: largest * LINE, lines: 1, largest, smallest });

/** roundRect() is missing in the browsers of older phones. */
export function plate(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number, colour: string) {
    context.beginPath();
    context.moveTo(x + radius, y);
    context.arcTo(x + width, y, x + width, y + height, radius);
    context.arcTo(x + width, y + height, x, y + height, radius);
    context.arcTo(x, y + height, x, y, radius);
    context.arcTo(x, y, x + width, y, radius);
    context.closePath();
    context.fillStyle = colour;
    context.fill();
}

export function nail(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fillStyle = WHITE;
    context.fill();
}

export function lineOf(context: CanvasRenderingContext2D, width: number, colour: string) {
    context.strokeStyle = colour;
    context.lineWidth = width;
    context.lineCap = 'round';
    context.lineJoin = 'round';
}

/** The code on its white square. */
export function drawCode(context: CanvasRenderingContext2D, code: PosterCode, x: number, y: number, size: number, radius: number) {
    plate(context, x, y, size, size, radius, WHITE);
    // Every dot takes a whole number of pixels: the edges stay sharp in print.
    const dot = Math.floor(size / (code.dots + 2 * QUIET_ZONE));
    const inset = Math.round((size - code.dots * dot) / 2);
    context.save();
    context.translate(x + inset, y + inset);
    context.scale(dot, dot);
    context.fillStyle = '#000000';
    context.fill(new Path2D(code.path));
    context.restore();
}

/** The sign and the word like the logo of the site (157 × 48, app/_components/BrandMark.tsx), around the point. */
export function drawLogo(context: CanvasRenderingContext2D, x: number, y: number, width: number) {
    const scale = width / 157;
    context.save();
    context.translate(x - width / 2, y - 24 * scale);
    context.scale(scale, scale);

    context.save();
    context.scale(48 / 440, 48 / 440);
    context.translate(-56, -40);
    lineOf(context, 26, WHITE);
    context.stroke(new Path2D(STRINGS));
    context.save();
    context.translate(256, 318);
    context.rotate((-6 * Math.PI) / 180);
    context.translate(-256, -318);
    plate(context, 71, 178, 370, 280, 62, AMBER);
    lineOf(context, 40, DEEP);
    context.stroke(new Path2D(FACE));
    context.restore();
    nail(context, 256, 86, 31);
    context.restore();

    context.translate(55, 10.4);
    context.scale(101.4 / 2800, 27.5 / 760);
    context.translate(-40, 735);
    context.fillStyle = WHITE;
    context.fill(new Path2D(WORD));
    context.restore();
}

// ---------- the sheets ----------

/** A sign on a nail with the name of the place, as in the mark of Kelchi. */
function drawLarge(pen: Pen, words: PosterWords, code: PosterCode) {
    const { context } = pen;
    const middle = SHEET.width / 2;
    lineOf(context, 56, WHITE);
    context.beginPath();
    context.moveTo(540, 620);
    context.lineTo(middle, 190);
    context.lineTo(1560, 620);
    context.stroke();
    plate(context, 200, 560, 1700, 1800, 170, AMBER);
    nail(context, middle, 190, 76);

    const name = { width: 1460, lines: 3, largest: 250, smallest: 84 };
    if (words.place) {
        write(pen, words.name, middle, 785, { ...name, height: 340 }, { weight: 700, colour: DEEP });
        write(pen, words.place, middle, 1020, line(1460, 74, 52), { weight: 600, colour: DEEP });
    } else {
        write(pen, words.name, middle, 830, { ...name, height: 430 }, { weight: 700, colour: DEEP });
    }
    drawCode(context, code, 510, 1100, 1080, 80);
    write(pen, words.address, middle, 2270, line(1460, 70, 44), { weight: 600, colour: DEEP });

    const lines = words.lines ?? POSTER_LINES.large;
    write(pen, lines.ru, middle, 2480, line(1860, 112, 60), { weight: 700, colour: WHITE });
    write(pen, lines.ky, middle, 2605, line(1860, 88, 50), { weight: 500, colour: WHITE });
    drawLogo(context, middle, 2790, 460);
}

const CARD = { width: SHEET.width / 2, height: SHEET.height / 2 } as const;

function drawCard(pen: Pen, words: PosterWords, code: PosterCode, lines: { ru: string; ky: string } = words.lines ?? POSTER_LINES.small) {
    const { context } = pen;
    const middle = CARD.width / 2;
    plate(context, 90, 90, 870, 1090, 90, AMBER);
    write(pen, lines.ru, middle, 200, { width: 740, height: 150, lines: 2, largest: 64, smallest: 40 }, { weight: 700, colour: DEEP });
    drawCode(context, code, 235, 306, 580, 44);
    if (words.place) {
        write(pen, words.name, middle, 992, { width: 760, height: 130, lines: 2, largest: 74, smallest: 44 }, { weight: 700, colour: DEEP });
        write(pen, words.place, middle, 1100, line(760, 46, 34), { weight: 600, colour: DEEP });
    } else {
        write(pen, words.name, middle, 1033, { width: 760, height: 190, lines: 2, largest: 82, smallest: 44 }, { weight: 700, colour: DEEP });
    }
    write(pen, lines.ky, middle, 1252, line(900, 44, 34), { weight: 500, colour: WHITE });
    drawLogo(context, middle, 1368, 260);
}

/** One small card as a picture: to send in a messenger or to put on a business card. */
export const PICTURE = CARD;

export function drawPicture(context: CanvasRenderingContext2D, family: string, words: PosterWords, code: PosterCode) {
    context.fillStyle = VIOLET;
    context.fillRect(0, 0, CARD.width, CARD.height);
    // Whoever looks at it may be anywhere, so not «Пока вы здесь».
    drawCard({ context, family }, words, code, words.lines ?? POSTER_LINES.large);
}

function drawSmall(pen: Pen, words: PosterWords, code: PosterCode) {
    const { context } = pen;
    for (const [x, y] of [[0, 0], [CARD.width, 0], [0, CARD.height], [CARD.width, CARD.height]]) {
        context.save();
        context.translate(x, y);
        drawCard(pen, words, code);
        context.restore();
    }
    // Where to cut.
    lineOf(context, 3, WHITE);
    context.beginPath();
    context.moveTo(CARD.width, 0);
    context.lineTo(CARD.width, SHEET.height);
    context.moveTo(0, CARD.height);
    context.lineTo(SHEET.width, CARD.height);
    context.stroke();
}

/** Reads the code from the page (qrcode.react, without a margin). */
export const readCode = (svg: SVGSVGElement): PosterCode => ({
    dots: Number(svg.getAttribute('viewBox')?.split(' ')[2]),
    path: svg.lastElementChild?.getAttribute('d') ?? '',
});

/** The font of the page, loaded in every weight the sheets use. */
export async function posterFont(): Promise<string> {
    const family = getComputedStyle(document.body).fontFamily;
    await Promise.all([500, 600, 700].map((weight) => document.fonts.load(`${weight} 40px ${family}`)));
    return family;
}

/** Draws the whole sheet. `family`: the font of the page, already loaded. */
export function drawPoster(context: CanvasRenderingContext2D, family: string, kind: PosterKind, words: PosterWords, code: PosterCode) {
    context.fillStyle = VIOLET;
    context.fillRect(0, 0, SHEET.width, SHEET.height);
    (kind === 'large' ? drawLarge : drawSmall)({ context, family }, words, code);
}
