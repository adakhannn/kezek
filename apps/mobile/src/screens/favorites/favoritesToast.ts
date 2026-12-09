import { useToast } from '../../contexts/ToastContext';

type ShowToast = ReturnType<typeof useToast>['showToast'];

const SILENT: { showToast: ShowToast } = { showToast: () => undefined };

/**
 * The toast of the hearts, which sit on many screens: outside a ToastProvider (a screen rendered on its
 * own) the notices are dropped instead of failing the screen. useToast always reads the context first,
 * so the hook order is the same either way.
 */
export function useFavoritesToast(): { showToast: ShowToast } {
    try {
        return useToast();
    } catch {
        return SILENT;
    }
}
