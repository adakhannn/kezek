import { useEffect, useRef, useState } from 'react';
import type { TextInput } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { clientContactPhone } from '@shared-client/phoneInput';
import { normalizePhoneE164 } from '@shared-client/validation';
import { useLanguage } from '../../i18n';
import { supabase } from '../../lib/supabase';

async function readClientPhone(userId: string) {
    const [auth, profile] = await Promise.all([
        supabase.auth.getSession(),
        supabase.from('profiles').select('phone, whatsapp_phone, whatsapp_verified').eq('id', userId).maybeSingle(),
    ]);
    if (profile.error) throw profile.error;
    const user = auth.data.session?.user;
    const row = profile.data as { phone?: string | null; whatsapp_phone?: string | null; whatsapp_verified?: boolean | null } | null;
    return clientContactPhone({
        profilePhone: row?.phone, accountPhone: user?.id === userId ? user.phone : null,
        whatsappPhone: row?.whatsapp_phone, whatsappVerified: row?.whatsapp_verified,
    });
}

/** «Ваш телефон» on step «Проверка». */
export type ClientPhoneField = { value: string; error: string | null; onChange: (value: string) => void };

/**
 * A signed-in client whose profile and account have no number is asked for one before booking, so that the salon has somebody
 * to call; a confirmed WhatsApp number is already in the field (the website's useClientPhone). Anybody else sees no field. A
 * failed read asks for nothing: the server answers client_phone_required then, and `ask` opens the field. `missing`: the server
 * has said already that there is no number, so the field does not wait for the read. `draft` keeps what is typed when the screen
 * does not stay.
 */
export function useClientPhone(userId: string | null, missing = false, draft?: { typed: string | null; onType: (value: string) => void }) {
    const { t } = useLanguage();
    // Never from a cache: the number given with the last booking is in the profile now.
    const known = useQuery({
        queryKey: ['client-phone', userId], queryFn: () => readClientPhone(userId as string), enabled: !!userId, retry: false, gcTime: 0,
    }).data;
    const [own, setOwn] = useState<string | null>(null);
    const { typed, onType } = draft ?? { typed: own, onType: setOwn };
    const [refused, setRefused] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Counts the times the field must be shown to the client: it may not be on the screen yet when it is asked for. */
    const [shown, setShown] = useState(0);
    const input = useRef<TextInput>(null);

    useEffect(() => {
        if (shown > 0) input.current?.focus();
    }, [shown]);

    const value = typed ?? known?.suggested ?? '';
    const refuse = (message: string) => {
        setRefused(true);
        setError(message);
        setShown((count) => count + 1);
    };
    const field: ClientPhoneField | null = userId && (refused || missing || known?.phone === null)
        ? { value, error, onChange: (text) => { onType(text); setError(null); } }
        : null;

    return {
        field,
        input,
        /** The number for the booking: undefined when it is not asked for, null when the field says what is wrong with it. */
        read: (): string | null | undefined => {
            if (!field) return undefined;
            const phone = normalizePhoneE164(value);
            if (!phone) refuse(t(value.trim() ? 'ui.phone.invalid' : 'booking.error.clientPhoneRequired'));
            return phone;
        },
        /** The server knows no number of this client. */
        ask: () => refuse(t('booking.error.clientPhoneRequired')),
    };
}
