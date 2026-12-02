import React, { createContext, useContext, useState, useCallback, useMemo, useRef } from 'react';
import Toast, { type ToastType } from '../components/ui/Toast';

type ToastContextType = {
    /** Shows a notice; it stays for a reading-time duration (longer for errors) unless `duration` is given. */
    showToast: (message: string, type?: ToastType, options?: { duration?: number }) => void;
};

const ToastContext = createContext<ToastContextType | undefined>(undefined);

type ToastState = { message: string; type: ToastType; visible: boolean; id: number; duration?: number };

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const nextId = useRef(0);
    const [toast, setToast] = useState<ToastState>({
        message: '',
        type: 'info',
        visible: false,
        id: 0,
    });

    const showToast = useCallback<ToastContextType['showToast']>((message, type = 'info', options) => {
        nextId.current += 1;
        setToast({ message, type, visible: true, id: nextId.current, duration: options?.duration });
    }, []);

    const hideToast = useCallback(() => {
        setToast((prev) => ({ ...prev, visible: false }));
    }, []);

    const value = useMemo(() => ({ showToast }), [showToast]);

    return (
        <ToastContext.Provider value={value}>
            {children}
            <Toast
                message={toast.message}
                type={toast.type}
                visible={toast.visible}
                onHide={hideToast}
                duration={toast.duration}
                showId={toast.id}
            />
        </ToastContext.Provider>
    );
}

export function useToast() {
    const context = useContext(ToastContext);
    if (!context) {
        throw new Error('useToast must be used within ToastProvider');
    }
    return context;
}
