/**
 * Утилиты для отладки
 */

import Constants from 'expo-constants';
import { logDebug } from '../lib/log';

/**
 * Выводит информацию о переменных окружения в консоль
 */
export function logEnvVars() {
    logDebug('Debug', 'Environment Variables Debug', {
        supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ? 'SET' : 'NOT SET',
        supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ? 'SET' : 'NOT SET',
        apiUrl: process.env.EXPO_PUBLIC_API_URL ? 'SET' : 'NOT SET',
        expoConfigExtra: Constants.expoConfig?.extra,
    });
}
