import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
    CLIENT_IMPORT_MAX_ROWS,
    CLIENT_IMPORT_SAMPLE_ROWS,
    clientImportSkippedLines,
    type ClientImportResult,
    type ClientImportRow,
} from '@shared-client/clientImport';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Sheet from '../../../components/ui/Sheet';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { formatPhone } from '../../../utils/format';
import { clientImportFailure, importClients, pickClientFile } from './clientsImport';

type Ready = { fileName: string; rows: ClientImportRow[]; skipped: number[]; counts: ClientImportResult };
type Busy = 'reading' | 'applying' | null;

const HINTS: readonly MobileI18nKey[] = [
    'clientCard.import.hint.columns', 'clientCard.import.hint.excel', 'clientCard.import.hint.known', 'clientCard.import.hint.own',
];

/** The website's import dialog in a sheet: choose a CSV, see what is new and the first rows, confirm. */
export default function ClientsImportSheet({ visible, bizId, onClose, onImported }: {
    visible: boolean;
    bizId: string;
    onClose: () => void;
    onImported: () => void;
}) {
    const { t } = useLanguage();
    const [busy, setBusy] = useState<Busy>(null);
    const [error, setError] = useState<string | null>(null);
    const [ready, setReady] = useState<Ready | null>(null);
    const [added, setAdded] = useState<number | null>(null);

    const close = () => {
        if (busy === 'applying') return;
        onClose();
        setError(null);
        setReady(null);
        setAdded(null);
    };

    const choose = async () => {
        setBusy('reading');
        setError(null);
        try {
            const picked = await pickClientFile().catch(() => 'failed' as const);
            if (picked === null) return;
            setReady(null);
            if (picked === 'failed') setError(t('clientCard.import.error.read'));
            else if (!picked.parsed.ok) setError(t(`clientCard.import.error.${picked.parsed.error}`, { count: CLIENT_IMPORT_MAX_ROWS }));
            else {
                const { rows, skipped } = picked.parsed;
                const counts = await importClients({ bizId, rows, apply: false });
                setReady({ fileName: picked.name, rows, skipped, counts });
            }
        } catch (failure) {
            setError(t(`clientCard.import.error.${clientImportFailure(failure)}`));
        } finally {
            setBusy(null);
        }
    };

    const apply = async () => {
        if (!ready || busy) return;
        setBusy('applying');
        setError(null);
        try {
            const result = await importClients({ bizId, rows: ready.rows, apply: true });
            setAdded(result.added);
            onImported();
        } catch (failure) {
            setError(t(`clientCard.import.error.${clientImportFailure(failure)}`));
        } finally {
            setBusy(null);
        }
    };

    const counts = ready?.counts;
    const canApply = !!counts && counts.added > 0;
    const lines: [MobileI18nKey, number][] = counts ? [
        ['clientCard.import.count.added', counts.added],
        ['clientCard.import.count.existing', counts.existing],
        ['clientCard.import.count.duplicates', counts.duplicates],
        ['clientCard.import.count.team', counts.team],
        ['clientCard.import.count.skipped', (ready?.skipped.length ?? 0) + counts.invalid],
    ] : [];

    return (
        <Sheet visible={visible} onClose={close} title={t('clientCard.import.title')} testID="clients-import-sheet">
            {added !== null ? (
                <View style={styles.sheet}>
                    <FeedbackBanner variant="success" message={t('clientCard.import.done', { count: added })} compact />
                    <Button title={t('clientCard.import.close')} onPress={close} fullWidth testID="clients-import-close" />
                </View>
            ) : (
                <View style={styles.sheet}>
                    {ready ? null : HINTS.map((key) => <Text key={key} style={styles.hint}>{t(key)}</Text>)}
                    {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                    {ready ? (
                        <View style={styles.preview} testID="clients-import-preview">
                            <Text style={styles.file} numberOfLines={2}>{ready.fileName}</Text>
                            {lines.filter(([, value], index) => index === 0 || value > 0).map(([key, value]) => (
                                <View key={key} style={styles.row} accessible>
                                    <Text style={styles.label}>{t(key)}</Text>
                                    <Text style={styles.value}>{value}</Text>
                                </View>
                            ))}
                            {ready.skipped.length > 0 ? (
                                <Text style={styles.note}>{t('clientCard.import.skippedLines', { lines: clientImportSkippedLines(ready.skipped) })}</Text>
                            ) : null}
                            <Text style={styles.sample}>{t('clientCard.import.sample')}</Text>
                            {ready.rows.slice(0, CLIENT_IMPORT_SAMPLE_ROWS).map((row, index) => (
                                <View key={index} style={styles.row} accessible>
                                    <Text style={styles.name} numberOfLines={2}>{row.name || t('clientCard.noName')}</Text>
                                    <Text style={styles.phone}>{formatPhone(row.phone) || row.phone}</Text>
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {canApply ? (
                        <Button
                            title={t('clientCard.import.apply', { count: counts.added })}
                            onPress={() => void apply()}
                            loading={busy === 'applying'}
                            disabled={busy !== null}
                            fullWidth
                            testID="clients-import-apply"
                        />
                    ) : null}
                    <Button
                        title={t(ready ? 'clientCard.import.chooseOther' : 'clientCard.import.choose')}
                        onPress={() => void choose()}
                        variant={canApply ? 'outline' : 'primary'}
                        loading={busy === 'reading'}
                        disabled={busy !== null}
                        fullWidth
                        testID="clients-import-choose"
                    />
                </View>
            )}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    sheet: { gap: space.md },
    preview: { gap: space.sm },
    hint: { ...typeScale.body, color: colors.text.secondary },
    file: { ...typeScale.bodyStrong, color: colors.text.primary },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
    label: { ...typeScale.body, color: colors.text.secondary, flex: 1 },
    value: { ...typeScale.bodyStrong, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    note: { ...typeScale.caption, color: colors.text.secondary },
    sample: { ...typeScale.caption, color: colors.text.secondary, marginTop: space.xs },
    name: { ...typeScale.body, color: colors.text.primary, flex: 1 },
    phone: { ...typeScale.body, color: colors.text.secondary, fontVariant: ['tabular-nums'] },
});
