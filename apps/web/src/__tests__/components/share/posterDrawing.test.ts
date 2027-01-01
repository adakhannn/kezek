/** @jest-environment node */
import { drawPicture, drawPoster, fitText, type PosterKind, type PosterWords, type TextBox } from '@/components/share/posterDrawing';

/** Every letter is half as wide as it is high. */
const widthOf = (text: string) => [...text].length / 2;
const box: TextBox = { width: 1000, height: 400, lines: 3, largest: 200, smallest: 50 };

describe('fitText', () => {
    it('writes a short name in one line, as large as it may be', () => {
        expect(fitText(widthOf, 'Айсулуу', box)).toEqual({ lines: ['Айсулуу'], size: 200 });
    });

    it('breaks a longer name between the words, into lines of a similar length', () => {
        const { lines, size } = fitText(widthOf, 'Салон красоты Ак-Шоола на Курманжан-Датка', box);
        expect(lines).toEqual(['Салон красоты', 'Ак-Шоола на', 'Курманжан-Датка']);
        expect(size).toBe(Math.floor(400 / (3 * 1.1)));
    });

    it('keeps one line while two would not make the letters much larger', () => {
        // One line of 20 letters: 100 pixels a letter; two lines would give 181, three no more.
        expect(fitText(widthOf, 'Барбершоп на Масалие', { ...box, height: 230 })).toEqual({ lines: ['Барбершоп на Масалие'], size: 100 });
    });

    it('never goes over the box: a name too long for it loses its end, not its beginning', () => {
        const name = 'Международная академия парикмахерского искусства и ногтевого сервиса имени Курманжан Датки в городе Ош, филиал на улице Масалиева';
        const { lines, size } = fitText(widthOf, name, { ...box, height: 200 });
        expect(size).toBe(50);
        expect(lines).toHaveLength(3);
        for (const line of lines) expect(widthOf(line) * size).toBeLessThanOrEqual(1000);
        expect(lines[0]).toBe('Международная академия парикмахерского');
        expect(lines[2].endsWith('…')).toBe(true);
    });

    it('cuts one word that is longer than the line', () => {
        const { lines, size } = fitText(widthOf, 'к'.repeat(60), box);
        expect(lines).toEqual([`${'к'.repeat(39)}…`]);
        expect(size).toBe(50);
    });
});

describe('drawPoster', () => {
    type Written = { text: string; font: string; x: number; y: number };

    /** Remembers the words and where they stand; the rest of the pen only answers. */
    function draw(kind: PosterKind | 'picture', words: PosterWords) {
        const written: Written[] = [];
        const codes: { x: number; y: number; dot: number }[] = [];
        let at = { x: 0, y: 0, scale: 1 };
        const before: (typeof at)[] = [];
        const context = {
            font: '',
            save: () => before.push(at),
            restore: () => { at = before.pop()!; },
            translate: (x: number, y: number) => { at = { ...at, x: at.x + x * at.scale, y: at.y + y * at.scale }; },
            scale: (x: number) => { at = { ...at, scale: at.scale * x }; },
            measureText: (text: string) => ({ width: widthOf(text) * 100 }),
            fillText(text: string, x: number, y: number) { written.push({ text, font: this.font, x: at.x + x, y: at.y + y }); },
            fill: (path?: { d: string }) => { if (path?.d === 'dots') codes.push({ x: at.x, y: at.y, dot: at.scale }); },
        };
        const pen = new Proxy(context as Record<string, unknown>, {
            get: (target, key: string) => target[key] ?? (() => undefined),
            set: (target, key: string, value) => { target[key] = value; return true; },
            has: () => false,
        });
        const code = { dots: 29, path: 'dots' };
        if (kind === 'picture') drawPicture(pen as unknown as CanvasRenderingContext2D, 'Geist', words, code);
        else drawPoster(pen as unknown as CanvasRenderingContext2D, 'Geist', kind, words, code);
        return { written, codes };
    }

    beforeAll(() => { Object.assign(globalThis, { Path2D: class { constructor(public d: string) {} } }); });
    afterAll(() => { delete (globalThis as { Path2D?: unknown }).Path2D; });

    const words = { name: 'Салон «Пример»', place: 'Филиал Черёмушки', address: 'kelchi.kg/b/primer' };

    it('says whose sheet it is, where, how to book and the address in letters', () => {
        const { written, codes } = draw('large', words);
        expect(written.map(({ text }) => text)).toEqual([
            'Салон «Пример»', 'Филиал Черёмушки', 'kelchi.kg/b/primer', 'Наведите камеру и запишитесь', 'Камераны каратып, жазылып коюңуз',
        ]);
        // Everything stands in the middle of the sheet, one under the other.
        expect(new Set(written.map(({ x }) => x))).toEqual(new Set([1050]));
        expect(written.map(({ y }) => y)).toEqual([...written.map(({ y }) => y)].sort((one, two) => one - two));
        expect(codes).toHaveLength(1);
    });

    it('leaves no empty line without a branch', () => {
        expect(draw('large', { ...words, place: null }).written).toHaveLength(4);
    });

    it.each(['large', 'small'] as const)('draws the dots of the code on whole pixels, with the white border a camera needs: %s', (kind) => {
        for (const { x, y, dot } of draw(kind, words).codes) {
            expect([x, y, dot].every(Number.isInteger)).toBe(true);
            // A millimetre is 10 pixels: a phone reads dots from about half a millimetre.
            expect(dot).toBeGreaterThanOrEqual(kind === 'large' ? 25 : 12);
        }
    });

    it('the picture to download is one of those cards', () => {
        const [card, sheet] = [draw('picture', words), draw('small', words)];
        expect(card.codes).toEqual([sheet.codes[0]]);
        expect(card.written.map(({ text }) => text)).toEqual(expect.arrayContaining([words.name, words.place]));
        // It is sent to people who are not here.
        expect(card.written.map(({ text }) => text).join(' ')).not.toContain('Пока вы здесь');
    });

    it('puts the same card four times on the sheet to cut', () => {
        const { written, codes } = draw('small', { name: 'Айсулуу', place: 'Салон «Пример»', address: words.address });
        expect(written.filter(({ text }) => text === 'Айсулуу').map(({ x }) => x)).toEqual([525, 1575, 525, 1575]);
        expect(written.filter(({ text }) => text === 'Салон «Пример»')).toHaveLength(4);
        expect(written.filter(({ text }) => text === 'Азыр эле кийинки жолкуга жазылып коюңуз')).toHaveLength(4);
        expect(codes).toHaveLength(4);
    });
});
