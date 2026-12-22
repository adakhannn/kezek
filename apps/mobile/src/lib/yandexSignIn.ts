import * as SecureStore from 'expo-secure-store';

import { createMobileAuthProof } from './authCrypto';
import { YANDEX_ACTIVE_FLOW_STORAGE_KEY } from './authStorageKeys';

/**
 * Yandex sign-in through the website in the browser (audit U3). Supabase has no Yandex provider, so the
 * site checks the person and sends back a one-time code that only the secret kept here can redeem.
 */
export const YANDEX_RETURN_URL = 'kezek://auth/yandex';
/** The server keeps the attempt for ten minutes. */
const YANDEX_FLOW_TTL_MS = 10 * 60 * 1000;

export function isYandexReturnUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'kezek:' && parsed.hostname === 'auth' && parsed.pathname === '/yandex';
    } catch {
        return false;
    }
}

export function yandexReturnParam(url: string, name: 'code' | 'error'): string | null {
    try {
        return new URL(url).searchParams.get(name);
    } catch {
        return null;
    }
}

/** Keeps a new secret on the device (the app may be closed while the browser is open) and returns the address to open. */
export async function beginYandexSignIn(apiUrl: string): Promise<string> {
    const { codeVerifier, codeChallenge } = await createMobileAuthProof();
    await SecureStore.setItemAsync(YANDEX_ACTIVE_FLOW_STORAGE_KEY, JSON.stringify({ codeVerifier, startedAt: Date.now() }));
    return `${apiUrl}/api/auth/yandex/start?app_challenge=${codeChallenge}`;
}

/**
 * The secret of the attempt in progress: null when this device started none or it is too old. It stays until the
 * exchange succeeds, so a link with a foreign code or a lost connection does not spoil the real return.
 */
export async function readYandexVerifier(): Promise<string | null> {
    const raw = await SecureStore.getItemAsync(YANDEX_ACTIVE_FLOW_STORAGE_KEY);
    if (!raw) return null;
    try {
        const { codeVerifier, startedAt } = JSON.parse(raw) as { codeVerifier?: unknown; startedAt?: unknown };
        if (typeof codeVerifier !== 'string' || typeof startedAt !== 'number') return null;
        return Date.now() - startedAt > YANDEX_FLOW_TTL_MS ? null : codeVerifier;
    } catch {
        return null;
    }
}

/**
 * Why the attempt of this device failed, when its link came through the root listener: the browser window closed
 * without it (Android), or the app was closed meanwhile. The sign-in screen says it once.
 */
let refusal: { error: string; at: number } | null = null;
let refusalListener: (() => void) | null = null;

export function reportYandexRefusal(error: string): void {
    refusal = { error, at: Date.now() };
    refusalListener?.();
}

export function takeYandexRefusal(): string | null {
    const taken = refusal;
    refusal = null;
    // Said to a person who still remembers the attempt, not an hour later.
    return taken && Date.now() - taken.at <= YANDEX_FLOW_TTL_MS ? taken.error : null;
}

export function onYandexRefusal(listener: () => void): () => void {
    refusalListener = listener;
    return () => {
        if (refusalListener === listener) refusalListener = null;
    };
}

export async function forgetYandexSignIn(): Promise<void> {
    await SecureStore.deleteItemAsync(YANDEX_ACTIVE_FLOW_STORAGE_KEY);
}
