'use client';

import { CLIENT_IMPORT_NAME_MAX, clientAddOutcome } from '@shared-client/clientImport';
import { normalizePhoneE164 } from '@shared-client/validation';
import { useId, useState, type FormEvent } from 'react';

import { importClients } from './clientCardApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';

/**
 * «Добавить клиента» (outside review, 25 Dec 2026): a name and a phone before the first booking. It is a load of one
 * row, so the server tells a new number from a known one, the team's own and the limit. `onAdded` gets the card's key.
 */
export function ClientAddDialog({ bizId, onClose, onAdded, onOpenCard }: {
    bizId: string;
    onClose: () => void;
    onAdded: (key: string) => void;
    onOpenCard: (key: string) => void;
}) {
    const { t } = useLanguage();
    const formId = useId();
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ field: 'name' | 'phone' | null; text: string } | null>(null);
    const [knownKey, setKnownKey] = useState<string | null>(null);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        const number = normalizePhoneE164(phone);
        setKnownKey(null);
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
        const result = await importClients({ bizId, rows: [{ name: name.trim(), phone: number }], apply: true });
        setBusy(false);
        if (!result.ok) {
            setError({ field: null, text: t(`clients.import.error.${result.error}`) });
            return;
        }
        const outcome = clientAddOutcome(result.data);
        if (outcome === 'added') onAdded(`p:${number}`);
        else if (outcome === 'existing') setKnownKey(`p:${number}`);
        else setError({ field: 'phone', text: t(outcome === 'team' ? 'clients.add.error.team' : 'clients.add.error.phone') });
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
                    {knownKey ? (
                        <Button type="button" onClick={() => onOpenCard(knownKey)} data-testid="client-add-open">{t('clients.add.openCard')}</Button>
                    ) : null}
                    <Button type="submit" form={formId} variant={knownKey ? 'outline' : 'primary'} isLoading={busy} disabled={busy} data-testid="client-add-submit">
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
                    onChange={(value) => { setPhone(value); setKnownKey(null); if (error?.field === 'phone') setError(null); }}
                    error={error?.field === 'phone' ? error.text : undefined}
                />
                {error && error.field === null ? <p role="alert" className="type-body text-[var(--status-danger)]">{error.text}</p> : null}
                {knownKey
                    ? <p role="status" className="type-body text-[var(--text-primary)]">{t('clients.add.known')}</p>
                    : <p className="type-caption text-[var(--text-muted)]">{t('clients.add.hint')}</p>}
            </form>
        </Dialog>
    );
}
