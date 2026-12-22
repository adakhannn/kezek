'use client';

import { useRef, useState } from 'react';

import { importClients } from './clientCardApi';
import { readClientFile } from './clientsImport';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { CLIENT_IMPORT_MAX_ROWS, type ClientImportResult, type ClientImportRow } from '@/lib/clientCard/clientCardTypes';

const SAMPLE_ROWS = 5;
const SKIPPED_SHOWN = 10;

type Ready = { fileName: string; rows: ClientImportRow[]; skipped: number[]; counts: ClientImportResult };

/**
 * «Загрузить из файла» (audit P14): the file is read here, the server counts what is new (nothing is written), the
 * owner sees the counts and the first rows, then confirms.
 */
export function ClientsImportDialog({ bizId, onClose, onImported }: { bizId: string; onClose: () => void; onImported: () => void }) {
    const { t } = useLanguage();
    const fileRef = useRef<HTMLInputElement | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [ready, setReady] = useState<Ready | null>(null);
    const [added, setAdded] = useState<number | null>(null);

    const fill = (key: string, value: number) => t(key).replace('{count}', String(value));

    async function choose(file: File) {
        setBusy(true);
        setError(null);
        setReady(null);
        const parsed = await readClientFile(file).catch(() => null);
        if (!parsed?.ok) {
            setError(fill(`clients.import.error.${parsed ? parsed.error : 'read'}`, CLIENT_IMPORT_MAX_ROWS));
        } else {
            const counts = await importClients({ bizId, rows: parsed.rows, apply: false });
            if (counts.ok) setReady({ fileName: file.name, rows: parsed.rows, skipped: parsed.skipped, counts: counts.data });
            else setError(t(`clients.import.error.${counts.error}`));
        }
        setBusy(false);
    }

    async function apply() {
        if (!ready || busy) return;
        setBusy(true);
        setError(null);
        const result = await importClients({ bizId, rows: ready.rows, apply: true });
        setBusy(false);
        if (!result.ok) {
            setError(t(`clients.import.error.${result.error}`));
            return;
        }
        setAdded(result.data.added);
        onImported();
    }

    const counts = ready?.counts;
    const canApply = Boolean(counts && counts.added > 0);
    const lines: [string, number][] = counts ? [
        ['clients.import.count.added', counts.added],
        ['clients.import.count.existing', counts.existing],
        ['clients.import.count.duplicates', counts.duplicates],
        ['clients.import.count.team', counts.team],
        ['clients.import.count.skipped', (ready?.skipped.length ?? 0) + counts.invalid],
    ] : [];

    return (
        <Dialog
            open
            onClose={onClose}
            variant="sheet"
            dismissible={!busy}
            title={t('clients.import.title')}
            footer={added !== null ? (
                <Button type="button" onClick={onClose}>{t('clients.card.close', 'Закрыть')}</Button>
            ) : (
                <div className="flex flex-wrap gap-2">
                    {counts && canApply ? (
                        <Button type="button" onClick={() => void apply()} isLoading={busy} disabled={busy} data-testid="clients-import-apply">
                            {fill('clients.import.apply', counts.added)}
                        </Button>
                    ) : null}
                    <Button type="button" variant={canApply ? 'outline' : 'primary'} disabled={busy} onClick={() => fileRef.current?.click()}>
                        {t(ready ? 'clients.import.chooseOther' : 'clients.import.choose')}
                    </Button>
                </div>
            )}
        >
            <input
                ref={fileRef}
                type="file"
                accept=".csv,.txt,.tsv,text/csv,text/plain"
                className="hidden"
                aria-label={t('clients.import.choose')}
                data-testid="clients-import-file"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void choose(file);
                    event.target.value = '';
                }}
            />
            {added !== null ? (
                <p role="status" className="type-body text-[var(--text-primary)]">{fill('clients.import.done', added)}</p>
            ) : (
                <div className="space-y-4">
                    {ready ? null : (
                        <ul className="type-body list-disc space-y-2 pl-5 text-[var(--text-secondary)]">
                            <li>{t('clients.import.hint.columns')}</li>
                            <li>{t('clients.import.hint.excel')}</li>
                            <li>{t('clients.import.hint.known')}</li>
                            <li>{t('clients.import.hint.own')}</li>
                        </ul>
                    )}
                    {busy && !ready ? <p role="status" className="type-caption text-[var(--text-muted)]">{t('clients.import.checking')}</p> : null}
                    {error ? <p role="alert" className="type-body text-[var(--status-danger)]">{error}</p> : null}
                    {ready ? (
                        <div className="space-y-4" data-testid="clients-import-preview">
                            <p className="type-label break-words text-[var(--text-primary)]">{ready.fileName}</p>
                            <dl className="space-y-1">
                                {lines.filter(([, value], index) => index === 0 || value > 0).map(([key, value]) => (
                                    <div key={key} className="type-body flex justify-between gap-4">
                                        <dt className="text-[var(--text-secondary)]">{t(key)}</dt>
                                        <dd className="text-[var(--text-primary)]">{value}</dd>
                                    </div>
                                ))}
                            </dl>
                            {ready.skipped.length > 0 ? (
                                <p className="type-caption text-[var(--text-muted)]">
                                    {t('clients.import.skippedLines').replace('{lines}', ready.skipped.slice(0, SKIPPED_SHOWN).join(', ') + (ready.skipped.length > SKIPPED_SHOWN ? '…' : ''))}
                                </p>
                            ) : null}
                            <div>
                                <p className="type-caption mb-1 text-[var(--text-secondary)]">{t('clients.import.sample')}</p>
                                <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-md)] border border-[var(--border-subtle)]">
                                    {ready.rows.slice(0, SAMPLE_ROWS).map((row, index) => (
                                        <li key={index} className="type-body flex flex-wrap justify-between gap-x-4 px-3 py-2">
                                            <span className="min-w-0 break-words text-[var(--text-primary)]">{row.name || t('clients.noName', 'Без имени')}</span>
                                            <span className="text-[var(--text-muted)]">{row.phone}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    ) : null}
                </div>
            )}
        </Dialog>
    );
}
