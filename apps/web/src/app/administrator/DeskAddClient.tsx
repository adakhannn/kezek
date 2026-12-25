'use client';

import type { ClientAddOutcome, ClientImportRow } from '@shared-client/clientImport';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientAddDialog, type ClientAddAnswer } from '@/app/dashboard/clients/ClientAddDialog';
import { Button } from '@/components/ui/Button';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';

/**
 * «Добавить клиента» in the administrator's cabinet: a name and a phone into the salon's list. The list and the cards are the owner's,
 * so nothing opens after it, and a number that is a client already is only said to be known.
 */
export function DeskAddClient({ branchId }: { branchId: string }) {
    const { t } = useLanguage();
    const { toasts, showSuccess, removeToast } = useToast();
    const [open, setOpen] = useState(false);

    async function add(client: ClientImportRow): Promise<ClientAddAnswer> {
        try {
            const response = await fetch('/api/administrator/clients', {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branch_id: branchId, name: client.name, phone: client.phone }),
            });
            const json = await response.json().catch(() => null) as { ok?: boolean; data?: { result?: ClientAddOutcome }; message?: string } | null;
            if (response.ok && json?.ok && json.data?.result) return { ok: true, outcome: json.data.result };
            return { ok: false, text: json?.message || t('administrator.failed') };
        } catch {
            return { ok: false, text: t('clients.import.error.network') };
        }
    }

    return (
        <>
            <Button type="button" variant="outline" onClick={() => setOpen(true)} data-testid="desk-client-add">{t('clients.add.button')}</Button>
            {open ? (
                <ClientAddDialog
                    add={add}
                    hint={t('administrator.addClient.hint')}
                    known={t('administrator.addClient.known')}
                    onClose={() => setOpen(false)}
                    onAdded={({ name }) => { setOpen(false); showSuccess(t('administrator.addClient.done').replace('{name}', () => name)); }}
                />
            ) : null}
            <ToastContainer toasts={toasts} onRemove={removeToast} />
        </>
    );
}
