import { toCsv, type CsvValue } from '@/lib/csv';

/**
 * Saves rows as a CSV file in the browser, built by the shared formula-safe toCsv. A BOM first, so
 * Excel reads Cyrillic as UTF-8. Client-only (document, URL.createObjectURL).
 */
export function downloadCsvRows(fileName: string, rows: ReadonlyArray<ReadonlyArray<CsvValue>>): void {
    const blob = new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}
