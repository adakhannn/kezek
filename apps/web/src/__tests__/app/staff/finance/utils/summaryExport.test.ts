/** @jest-environment jsdom */
import { exportShiftSummaryToCSV } from '@/app/staff/finance/utils/export';

test('summary CSV uses one full-receipt basis and explicit components', async () => {
    let captured:Blob | undefined;
    const previousCreate = URL.createObjectURL;
    const previousRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn((blob:Blob | MediaSource) => {captured=blob as Blob;return 'blob:test';});
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => {});
    try {
        exportShiftSummaryToCSV(null,{displayTotalAmount:251,totalConsumables:49,masterShare:150.505,salonShare:149.5},[],new Date('2026-10-12T06:00:00Z'));
        const csv = await new Promise<string>((resolve,reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsText(captured!);
        });
        expect(csv).toContain('"Итого с расходниками (сом)","300"');
        expect(csv).toContain('"Выручка (сом)","251"');
        expect(csv).toContain('"Расходники (сом)","49"');
        expect(csv).toContain('"Мастеру (сом)","150.51"');
        expect(csv).toContain('"Бизнесу (сом)","149.50"');
    } finally {
        URL.createObjectURL = previousCreate;
        URL.revokeObjectURL = previousRevoke;
        click.mockRestore();
    }
});

test('the master\'s own summary CSV leaves out the salon share (FINANCE_RULES glossary)', async () => {
    let captured:Blob | undefined;
    const previousCreate = URL.createObjectURL;
    const previousRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn((blob:Blob | MediaSource) => {captured=blob as Blob;return 'blob:test';});
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => {});
    try {
        exportShiftSummaryToCSV(null,{displayTotalAmount:251,totalConsumables:49,masterShare:150.505,salonShare:149.5},[],new Date('2026-10-12T06:00:00Z'),undefined,undefined,'master');
        const csv = await new Promise<string>((resolve,reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsText(captured!);
        });
        expect(csv).toContain('"Ваш заработок (сом)","150.51"');
        expect(csv).not.toContain('Бизнесу');
        expect(csv).not.toContain('149.50');
    } finally {
        URL.createObjectURL = previousCreate;
        URL.revokeObjectURL = previousRevoke;
        click.mockRestore();
    }
});
