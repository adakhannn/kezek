'use client';

import { CLIENT_IMPORT_NAME_MAX, type ClientAddOutcome, type ClientImportRow } from '@shared-client/clientImport';
import { normalizePhoneE164 } from '@shared-client/validation';
import { useId, useState, type FormEvent } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';

/** What came of the client on the server; `text` is a refusal as the person reads it. */
export type ClientAddAnswer = { ok: true; outcome: ClientAddOutcome } | { ok: false; text: string };

/**
 * «Добавить клиента» (outside review, 25 Dec 2026): a name and a phone before the first booking. The server tells a new
 * number from a known one and from the team's own. The owner opens the card of a known client; an administrator
 * (docs/ADMINISTRATOR.md) has no cards, so there is no `onOpenCard`, and `hint` and `known` are said in other words.
 */
export function ClientAddDialog({ add, hint, known, onClose, onAdded, onOpenCard }: {
    add: (client: ClientImportRow) => Promise<ClientAddAnswer>;
    hint: string;
    known: string;
    onClose: () => void;
    onAdded: (client: ClientImportRow) => void;
    onOpenCard?: (client: ClientImportRow) => void;
}) {
    const { t } = useLanguage();
    const formId = useId();
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ field: 'name' | 'phone' | null; text: string } | null>(null);
    const [knownClient, setKnownClient] = useState<ClientImportRow | null>(null);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        const number = normalizePhoneE164(phone);
        setKnownClient(null);
        if (!name.trim()) {
            setError({ field: 'name', text: t('clients.add.error.name') });
            return;
        }
        if (!number) {
            setError({ field: 'phone', text: t('clients.add.error.phone') });
            return;
        }
        setBusy(true);
        setError(null);
        const client = { name: name.trim(), phone: number };
        const answer = await add(client);
        setBusy(false);
        if (!answer.ok) setError({ field: null, text: answer.text });
        else if (answer.outcome === 'added') onAdded(client);
        else if (answer.outcome === 'existing') setKnownClient(client);
        else setError({ field: 'phone', text: t(answer.outcome === 'team' ? 'clients.add.error.team' : 'clients.add.error.phone') });
    }

    return (
        <Dialog
            open
            onClose={onClose}
            variant="sheet"
            dismissible={!busy}
            title={t('clients.add.title')}
            footer={(
                <div className="flex flex-wrap gap-2">
                    {knownClient && onOpenCard ? (
                        <Button type="button" onClick={() => onOpenCard(knownClient)} data-testid="client-add-open">{t('clients.add.openCard')}</Button>
                    ) : null}
                    <Button type="submit" form={formId} variant={knownClient && onOpenCard ? 'outline' : 'primary'} isLoading={busy} disabled={busy} data-testid="client-add-submit">
                        {t('clients.add.submit')}
                    </Button>
                </div>
            )}
        >
            <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
                <Input
                    label={t('clients.add.name')}
                    value={name}
                    maxLength={CLIENT_IMPORT_NAME_MAX}
                    autoComplete="off"
                    onChange={(event) => { setName(event.target.value); if (error?.field === 'name') setError(null); }}
                    error={error?.field === 'name' ? error.text : undefined}
                />
                <PhoneField
                    label={t('clients.add.phone')}
                    value={phone}
                    autoComplete="off"
                    onChange={(value) => { setPhone(value); setKnownClient(null); if (error?.field === 'phone') setError(null); }}
                    error={error?.field === 'phone' ? error.text : undefined}
                />
                {error && error.field === null ? <p role="alert" className="type-body text-[var(--status-danger)]">{error.text}</p> : null}
                {knownClient
                    ? <p role="status" className="type-body text-[var(--text-primary)]">{known}</p>
                    : <p className="type-caption text-[var(--text-muted)]">{hint}</p>}
            </form>
        </Dialog>
    );
}
