'use client';

import { phoneToSend } from '@shared-client/phoneInput';
import { useCallback, useEffect, useState } from 'react';

import { lookupClients } from '@/app/dashboard/clients/clientCardApi';
import type { ClientLookupItem } from '@/lib/clientCard/clientCardTypes';
import { validateName, validatePhone } from '@/lib/validation';

export type QuickDeskClientMode = 'none' | 'existing' | 'new';

/**
 * A row of «Из базы» (POST /api/dashboard/clients/lookup, client card step 3): a client of the business (an account or a
 * guest) or a platform account typed by its exact confirmed phone/e-mail (isClient false). `id`: the account id, else
 * the guest's key. An account is booked as the client; a guest fills the name and phone of the booking.
 */
export type FoundUser = {
    id: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
    kind: ClientLookupItem['kind'];
    key: string | null;
    accountId: string | null;
    visits: number;
    isClient: boolean;
};

export function foundUserFromLookup(item: ClientLookupItem): FoundUser | null {
    const id = item.accountId ?? item.key;
    if (!id) return null;
    return { id, full_name: item.name, email: item.email, phone: item.phone, kind: item.kind, key: item.key, accountId: item.accountId, visits: item.visits, isClient: item.isClient };
}

export type QuickDeskClientPayload = {
    clientId: string | null;
    clientName: string | null;
    clientPhone: string | null;
};

export type QuickDeskClientPayloadResult =
    | { ok: true; payload: QuickDeskClientPayload }
    | { ok: false; error: string };

type TranslateFn = (key: string, fallback?: string) => string;

async function searchUsersApi(bizId: string, q: string, signal: AbortSignal): Promise<FoundUser[]> {
    const items = await lookupClients({ bizId, q }, signal);
    return items.map(foundUserFromLookup).filter((item): item is FoundUser => item !== null);
}

export function useQuickDeskClient(bizId: string) {
    const [clientMode, setClientMode] = useState<QuickDeskClientMode>('none');
    const [searchQ, setSearchQ] = useState('');
    const [searchLoading, setSearchLoading] = useState(false);
    const [searchErr, setSearchErr] = useState<string | null>(null);
    const [foundUsers, setFoundUsers] = useState<FoundUser[]>([]);
    const [selectedClientId, setSelectedClientId] = useState('');
    const [newClientName, setNewClientName] = useState('');
    const [newClientPhone, setNewClientPhone] = useState('');

    const updateSearchQ = useCallback((value: string) => {
        setSearchQ(value);
        setSelectedClientId('');
        setFoundUsers([]);
        setSearchErr(null);
        setSearchLoading(clientMode === 'existing' && !!value.trim());
    }, [clientMode]);

    const updateClientMode = useCallback((mode: QuickDeskClientMode) => {
        setClientMode(mode);
        if (mode !== 'new') {
            setNewClientName('');
            setNewClientPhone('');
        }
        if (mode !== 'existing') {
            setSearchQ('');
            setFoundUsers([]);
            setSelectedClientId('');
            setSearchErr(null);
            setSearchLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!searchQ.trim() || clientMode !== 'existing') {
            return;
        }
        let active = true;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            void searchUsersApi(bizId, searchQ, controller.signal).then(items => {
                if (active) setFoundUsers(items);
            }).catch((error: unknown) => {
                if (!active) return;
                setSearchErr(error instanceof Error ? error.message : String(error));
                setFoundUsers([]);
            }).finally(() => {
                if (active) setSearchLoading(false);
            });
        }, 500);
        return () => {
            active = false;
            clearTimeout(timer);
            controller.abort();
        };
    }, [bizId, searchQ, clientMode]);

    const getClientPayload = useCallback(
        (t: TranslateFn): QuickDeskClientPayloadResult => {
            if (clientMode === 'none') {
                return { ok: true, payload: { clientId: null, clientName: null, clientPhone: null } };
            }
            if (clientMode === 'existing') {
                const picked = searchLoading ? undefined : foundUsers.find(user => user.id === selectedClientId);
                if (!picked) {
                    return {
                        ok: false,
                        error: t('bookings.desk.errors.selectClient', 'Выбери клиента из поиска'),
                    };
                }
                if (picked.accountId) {
                    return { ok: true, payload: { clientId: picked.accountId, clientName: null, clientPhone: null } };
                }
                // a guest of the business: the booking gets the name and phone of the card
                return { ok: true, payload: { clientId: null, clientName: picked.full_name?.trim() || picked.phone, clientPhone: picked.phone } };
            }
            const name = newClientName.trim();
            const phone = phoneToSend(newClientPhone);
            const nameValidation = validateName(name, true);
            if (!nameValidation.valid) {
                return {
                    ok: false,
                    error: name ? t('bookings.desk.errors.nameLength') : t('bookings.desk.errors.nameRequired', 'Введите имя клиента'),
                };
            }
            const phoneValidation = validatePhone(phone, true);
            if (!phoneValidation.valid) {
                return {
                    ok: false,
                    error: phone
                        ? t('phoneField.invalid', 'Введите 9 цифр после +996. Номер другой страны начните с «+».')
                        : t('bookings.desk.errors.phoneRequired', 'Введите телефон клиента'),
                };
            }
            return {
                ok: true,
                payload: { clientId: null, clientName: name, clientPhone: phone },
            };
        },
        [clientMode, selectedClientId, foundUsers, searchLoading, newClientName, newClientPhone],
    );

    // A new client: the button works, and getClientPayload says what is missing. A grey button said nothing about the phone.
    const canSubmitClient = clientMode !== 'existing' || (!searchLoading && foundUsers.some(user => user.id === selectedClientId));

    const reset = useCallback(() => {
        setClientMode('none');
        setSelectedClientId('');
        setSearchQ('');
        setFoundUsers([]);
        setNewClientName('');
        setNewClientPhone('');
        setSearchLoading(false);
        setSearchErr(null);
    }, []);

    return {
        clientMode,
        setClientMode: updateClientMode,
        searchQ,
        setSearchQ: updateSearchQ,
        foundUsers,
        selectedClientId,
        setSelectedClientId,
        newClientName,
        setNewClientName,
        newClientPhone,
        setNewClientPhone,
        searchLoading,
        searchErr,
        getClientPayload,
        canSubmitClient,
        reset,
    };
}
