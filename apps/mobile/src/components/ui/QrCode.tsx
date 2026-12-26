import { useMemo } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
// The encoder only (pure JS): no native module, no SVG, so it works in the installed build.
import QRCodeCore from 'qrcode/lib/core/qrcode';

/** Dark/light runs of each row of the QR matrix: one View per run instead of one per module. */
export function qrRows(value: string): { size: number; rows: { dark: boolean; length: number }[][] } {
    const { modules } = QRCodeCore.create(value, { errorCorrectionLevel: 'M' });
    const rows: { dark: boolean; length: number }[][] = [];
    for (let y = 0; y < modules.size; y += 1) {
        const runs: { dark: boolean; length: number }[] = [];
        for (let x = 0; x < modules.size; x += 1) {
            const dark = Boolean(modules.get(y, x));
            const last = runs[runs.length - 1];
            if (last && last.dark === dark) last.length += 1;
            else runs.push({ dark, length: 1 });
        }
        rows.push(runs);
    }
    return { size: modules.size, rows };
}

const QUIET_ZONE = 2;
// A QR code is scanned as black on white in any theme.
const QR_DARK = '#000000';
const QR_LIGHT = '#ffffff';

/** A QR code drawn with plain Views, for a link the user shows or photographs. */
export default function QrCode({ value, size = 200, label, testID }: { value: string; size?: number; label: string; testID?: string }) {
    const matrix = useMemo(() => qrRows(value), [value]);
    // A module is a whole number of the screen's own pixels: with a fraction each row is rounded by itself and white hairlines cross the code.
    const density = PixelRatio.get();
    const cell = Math.floor((size * density) / (matrix.size + QUIET_ZONE * 2)) / density;
    const side = cell * (matrix.size + QUIET_ZONE * 2);

    return (
        <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
            testID={testID}
            style={[styles.frame, { width: side, height: side, padding: cell * QUIET_ZONE }]}
        >
            {matrix.rows.map((runs, y) => (
                <View key={y} style={[styles.row, { height: cell }]}>
                    {runs.map((run, x) => (
                        <View
                            key={x}
                            style={{ width: run.length * cell, height: cell, backgroundColor: run.dark ? QR_DARK : QR_LIGHT }}
                        />
                    ))}
                </View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    frame: { backgroundColor: QR_LIGHT },
    row: { flexDirection: 'row' },
});
