import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useLanguage } from '../../../i18n';
import { catalogErrorText } from '../catalog/catalogErrors';
import { readReception, receptionKeys } from './receptionApi';

/** The tablets, the people and the history of one business: one answer for the tile, the day's screen and the settings. */
export function useReception(bizId: string | null) {
    return useQuery({
        queryKey: receptionKeys.overview(bizId ?? 'none'),
        queryFn: () => readReception(bizId as string),
        enabled: !!bizId,
        retry: false,
        staleTime: 60_000,
    });
}

/** The «Ресепшен» tile of the Business tab. Hidden while loading and on any failure (an older server): an extra entry, never a broken one. */
export function useReceptionEntry(bizId: string | null) {
    return { visible: !!useReception(bizId).data };
}

export type Send = <T>(key: string, run: () => Promise<T>) => Promise<T | null>;

/** One command of the owner at a time. A refusal is said in the server's words, and what the server has now is read after it either way. */
export function useReceptionCommands(bizId: string) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState<string | null>(null);
    const [refused, setRefused] = useState<{ key: string; text: string } | null>(null);
    const send: Send = async <T,>(key: string, run: () => Promise<T>) => {
        setBusy(key);
        setRefused(null);
        try {
            return await run();
        } catch (error) {
            setRefused({ key, text: catalogErrorText(error, t('receptionOwner.failed'), t) });
            return null;
        } finally {
            setBusy(null);
            void queryClient.invalidateQueries({ queryKey: receptionKeys.overview(bizId) });
        }
    };
    return { busy, refused, send };
}
