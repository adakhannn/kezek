/** @jest-environment node */
import { sheetPdf } from '@/components/share/posterPdf';

/** Bytes that are not letters: they must come through as they are. */
const JPEG = Uint8Array.from([0xff, 0xd8, 0x00, 0x0a, 0x80, 0xfe, 0x0d, 0x0a, 0xff, 0xd9]);

describe('sheetPdf', () => {
    const file = Buffer.from(sheetPdf(JPEG, { width: 2100, height: 2970 }));
    const text = file.toString('latin1');

    it('is one page of A4 that the picture fills', () => {
        expect(text.startsWith('%PDF-1.4\n')).toBe(true);
        expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
        expect(text).toContain('/Count 1');
        expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
        expect(text).toContain('q 595.28 0 0 841.89 0 0 cm /Sheet Do Q');
        expect(text).toContain('/Width 2100 /Height 2970');
    });

    it('holds the picture byte for byte', () => {
        const start = file.indexOf(JPEG);
        expect(start).toBeGreaterThan(0);
        expect(text.slice(0, start).endsWith('/Filter /DCTDecode /Length 10 >>\nstream\n')).toBe(true);
        expect(text.slice(start + JPEG.length).startsWith('\nendstream')).toBe(true);
    });

    it('says where each part begins', () => {
        const table = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
        expect(text.slice(table).startsWith('xref\n0 6\n')).toBe(true);
        const starts = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map(([, start]) => Number(start));
        expect(starts).toHaveLength(5);
        starts.forEach((start, index) => expect(text.slice(start).startsWith(`${index + 1} 0 obj\n`)).toBe(true));
    });
});
