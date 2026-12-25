'use client';

import { clientContactPhone } from '@shared-client/phoneInput';
import { normalizePhoneE164 } from '@shared-client/validation';
import { useEffect, useRef, useState } from 'react';

import { logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

/** «Ваш телефон» on step «Проверка». */
export type ClientPhoneField = { value: string; error: string | null; onChange: (value: string) => void };

/**
 * A signed-in client whose profile and account have no number is asked for one before booking, so that the salon has somebody
 * to call; a confirmed WhatsApp number is already in the field. Anybody else sees no field. A failed read asks for nothing:
 * the server answers client_phone_required then, and `ask` opens the field. `missing`: the server has already said that there is no number.
 */
export function useClientPhone(isAuthed: boolean, t: (key: string, fallback?: string) => string, missing = false) {
    const [asked, setAsked] = useState(missing);
    const [value, setValue] = useState('');
    const [error, setError] = useState<string | null>(null);
    /** Counts the times the field must be shown to the client: it may not be on the page yet when it is asked for. */
    const [shown, setShown] = useState(0);
    const input = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!isAuthed) return undefined;
        let left = false;
        void (async () => {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (!session) return;
                const { data, error: failure } = await supabase
                    .from('profiles')
                    .select('phone, whatsapp_phone, whatsapp_verified')
                    .eq('id', session.user.id)
                    .maybeSingle<{ phone: string | null; whatsapp_phone: string | null; whatsapp_verified: boolean | null }>();
                if (failure) throw failure;
                if (left) return;
                const known = clientContactPhone({
                    profilePhone: data?.phone, accountPhone: session.user.phone,
                    whatsappPhone: data?.whatsapp_phone, whatsappVerified: data?.whatsapp_verified,
                });
                setAsked(known.phone === null);
                setValue((typed) => typed || known.suggested);
            } catch (failure) {
                logWarn('BookingFlow', 'The number of the client was not read', { message: failure instanceof Error ? failure.message : null });
            }
        })();
        return () => { left = true; };
    }, [isAuthed]);

    useEffect(() => {
        if (shown > 0) input.current?.focus();
    }, [shown]);

    const refuse = (message: string) => {
        setAsked(true);
        setError(message);
        setShown((count) => count + 1);
    };

    const field: ClientPhoneField | null = isAuthed && asked
        ? { value, error, onChange: (typed) => { setValue(typed); setError(null); } }
        : null;

    return {
        field,
        input,
        /** The number for the booking: undefined when it is not asked for, null when the field says what is wrong with it. */
        read: (): string | null | undefined => {
            if (!field) return undefined;
            const phone = normalizePhoneE164(value);
            if (!phone) refuse(t(value.trim() ? 'booking.guest.phoneInvalid' : 'booking.error.clientPhoneRequired'));
            return phone;
        },
        /** The server knows no number of this client. */
        ask: () => refuse(t('booking.error.clientPhoneRequired')),
    };
}
