import { CERTIFICATE_LINES, type ShareTextLocale } from '@shared-client/shareTexts';

import {
    AMBER, DEEP, drawCode, drawLogo, fitText, line, LINE, lineOf, nail, plate, setFont, SHEET, VIOLET, WHITE, write,
    type Ink, type Pen, type PosterCode, type TextBox,
} from '@/components/share/posterDrawing';

/**
 * The picture of a gift certificate (docs/GIFT_CERTIFICATES.md): what the buyer sends in a messenger or prints. Drawn by the browser of
 * whoever opens it, like the posters, in the same colours (docs/brand/README.md): the sum hangs on the sign of Kelchi.
 */
export const CERTIFICATE_PICTURE = { width: 1500, height: 1050 } as const;

export type CertificateWords = {
    business: string;
    /** «2 000 сом». */
    sum: string;
    recipient: string | null;
    giver: string | null;
    /** The last day it pays, as people write it. */
    until: string;
    /** The code in three parts, for whoever types it. */
    code: string;
};

/** Lines from the left edge, the first on top. */
function writeLeft(pen: Pen, text: string, x: number, top: number, box: TextBox, { weight, colour }: Ink): number {
    const { context } = pen;
    setFont(pen, 100, weight);
    const { lines, size } = fitText((part) => context.measureText(part).width / 100, text, box);
    setFont(pen, size, weight);
    context.fillStyle = colour;
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    lines.forEach((part, index) => context.fillText(part, x, top + size * 0.85 + index * size * LINE));
    return top + lines.length * size * LINE;
}

export function drawCertificate(context: CanvasRenderingContext2D, family: string, words: CertificateWords, code: PosterCode, locale: ShareTextLocale) {
    const pen: Pen = { context, family };
    plate(context, 0, 0, CERTIFICATE_PICTURE.width, CERTIFICATE_PICTURE.height, 84, VIOLET);

    const named = writeLeft(pen, words.business, 80, 72, { width: 900, height: 130, lines: 2, largest: 62, smallest: 40 }, { weight: 700, colour: WHITE });
    const titled = writeLeft(pen, CERTIFICATE_LINES.title.ru, 80, named + 8, line(800, 50, 36), { weight: 500, colour: WHITE });
    writeLeft(pen, CERTIFICATE_LINES.title.ky, 80, titled, line(800, 38, 30), { weight: 500, colour: WHITE });
    drawLogo(context, 1268, 122, 300);

    // The sum on the sign, hung a little askew like the mark itself.
    lineOf(context, 24, WHITE);
    context.beginPath();
    context.moveTo(250, 520);
    context.lineTo(460, 372);
    context.lineTo(670, 500);
    context.stroke();
    context.save();
    context.translate(460, 595);
    context.rotate((-3.5 * Math.PI) / 180);
    plate(context, -350, -125, 700, 250, 62, AMBER);
    write(pen, words.sum, 0, 0, line(600, 132, 60), { weight: 700, colour: DEEP });
    context.restore();
    nail(context, 460, 372, 25);

    drawCode(context, code, 918, 232, 510, 52);
    write(pen, words.code, 1173, 794, line(510, 46, 30), { weight: 700, colour: WHITE });
    write(pen, CERTIFICATE_LINES.code[locale], 1173, 858, line(520, 38, 26), { weight: 500, colour: WHITE });
    write(pen, CERTIFICATE_LINES.until[locale].replace('{date}', () => words.until), 1173, 912, line(520, 38, 26), { weight: 500, colour: WHITE });

    let bottom = 790;
    if (words.recipient) bottom = writeLeft(pen, words.recipient, 80, bottom, { width: 760, height: 116, lines: 2, largest: 56, smallest: 34 }, { weight: 700, colour: WHITE }) + 8;
    if (words.giver) writeLeft(pen, CERTIFICATE_LINES.giver[locale].replace('{name}', () => words.giver!), 80, bottom, { width: 760, height: 92, lines: 2, largest: 46, smallest: 32 }, { weight: 500, colour: WHITE });
}

/** One certificate at the top of a sheet of A4, to cut out. */
export function drawCertificateSheet(context: CanvasRenderingContext2D, family: string, words: CertificateWords, code: PosterCode, locale: ShareTextLocale) {
    context.fillStyle = WHITE;
    context.fillRect(0, 0, SHEET.width, SHEET.height);
    const scale = 1700 / CERTIFICATE_PICTURE.width;
    context.save();
    context.translate((SHEET.width - 1700) / 2, 200);
    context.scale(scale, scale);
    drawCertificate(context, family, words, code, locale);
    context.restore();
}
