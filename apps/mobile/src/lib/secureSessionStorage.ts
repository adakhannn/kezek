import { getChunkedItem, removeChunkedItem, setChunkedItem } from './chunkedSecureStore';

/** The Supabase session in SecureStore; a session token is longer than one SecureStore value holds. */
export const secureSessionStorage = {
    getItem: (key: string) => getChunkedItem(key),
    setItem: (key: string, value: string) => setChunkedItem(key, value),
    removeItem: (key: string) => removeChunkedItem(key),
};
