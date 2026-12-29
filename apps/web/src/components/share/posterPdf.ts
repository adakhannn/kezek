/** A4 in points, the units of a PDF. */
const PAGE = { width: 595.28, height: 841.89 } as const;

/**
 * One picture on a sheet of A4, as a PDF file. A printer and a print shop open it in its true size, and a messenger sends it as it is: a
 * photo it would make smaller, and the camera could no longer read the code.
 */
export function sheetPdf(jpeg: Uint8Array, size: { width: number; height: number }): Uint8Array<ArrayBuffer> {
    const encoder = new TextEncoder();
    const parts: Uint8Array[] = [];
    let length = 0;
    const add = (part: string | Uint8Array) => {
        const bytes = typeof part === 'string' ? encoder.encode(part) : part;
        parts.push(bytes);
        length += bytes.length;
    };

    const draw = `q ${PAGE.width} 0 0 ${PAGE.height} 0 0 cm /Sheet Do Q`;
    const objects: (string | Uint8Array)[][] = [
        ['<< /Type /Catalog /Pages 2 0 R >>'],
        ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /XObject << /Sheet 5 0 R >> >> /Contents 4 0 R >>`],
        [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`],
        [
            `<< /Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
            jpeg,
            '\nendstream',
        ],
    ];

    add('%PDF-1.4\n');
    // Where each object begins: the table at the end leads to it.
    const starts = objects.map((object, index) => {
        const start = length;
        add(`${index + 1} 0 obj\n`);
        object.forEach(add);
        add('\nendobj\n');
        return start;
    });
    const table = length;
    add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}`);
    add(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);

    const file = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
        file.set(part, at);
        at += part.length;
    }
    return file;
}
