// The pure-JS encoder of the `qrcode` package (components/ui/QrCode.tsx); the package ships no types.
declare module 'qrcode/lib/core/qrcode' {
    type BitMatrix = { size: number; get(row: number, col: number): number | boolean };
    const QRCodeCore: {
        create(text: string, options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }): { modules: BitMatrix; version: number };
    };
    export default QRCodeCore;
}
