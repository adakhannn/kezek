'use client';

import {
    LOCAL_PHONE_PLACEHOLDER,
    LOCAL_PHONE_PREFIX,
    editPhoneField,
    isPhoneIncomplete,
    phoneCaretFromEnd,
    phoneFieldView,
} from '@shared-client/phoneInput';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';

import { Input } from './Input';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type PhoneFieldProps = Omit<
    ComponentProps<typeof Input>,
    'value' | 'onChange' | 'type' | 'inputMode' | 'placeholder' | 'maxLength' | 'pattern' | 'leading' | 'leadingDescription' | 'ref'
> & {
    /** The saved or typed number; a saved value is never rewritten until the person edits it. */
    value: string;
    /** Gets `+996…` (or `+7…`) as typed so far, '' for an empty field. */
    onChange: (value: string) => void;
    /** The line «another country: start with +»; off where the field next to it has said it. */
    foreignHint?: boolean;
    /** A WhatsApp code is sent here, and only +996 gets one (whatsAppOtpLimits): no word about other countries. */
    forCode?: boolean;
};

/**
 * The only phone field of the website: «+996» is already there and the person types 9 digits; a number of
 * another country starts with «+». The rules live in @shared-client/phoneInput (the app uses the same ones).
 * An unfinished number is reported when the person leaves the field, and stops the submit of a native form.
 */
export const PhoneField = forwardRef<HTMLInputElement, PhoneFieldProps>(function PhoneField(
    { value, onChange, foreignHint = true, forCode = false, helperText, error, autoComplete = 'tel', onBlur, ...props },
    ref,
) {
    const { t } = useLanguage();
    const input = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => input.current as HTMLInputElement);
    /** Digits to the right of the caret after the last edit; null when the caret is not ours to place. */
    const digitsAfterCaret = useRef<number | null>(null);
    const [, setEdits] = useState(0);
    const [edited, setEdited] = useState(false);
    const [left, setLeft] = useState(false);

    const view = phoneFieldView(value);
    const incomplete = edited && isPhoneIncomplete(value);
    const problem = incomplete ? t(view.local ? (forCode ? 'phoneField.invalidLocal' : 'phoneField.invalid') : 'phoneField.invalidForeign') : '';

    useLayoutEffect(() => {
        const element = input.current;
        if (!element || digitsAfterCaret.current === null) return;
        const caret = phoneCaretFromEnd(element.value, digitsAfterCaret.current);
        digitsAfterCaret.current = null;
        if (document.activeElement === element) element.setSelectionRange(caret, caret);
    });
    useLayoutEffect(() => {
        input.current?.setCustomValidity(problem);
    }, [problem]);

    return (
        <Input
            {...props}
            ref={input}
            type="tel"
            inputMode="tel"
            autoComplete={autoComplete}
            placeholder={LOCAL_PHONE_PLACEHOLDER}
            leading={view.local ? LOCAL_PHONE_PREFIX : undefined}
            leadingDescription={t('phoneField.codeShown')}
            value={view.text}
            onChange={(event) => {
                const { value: text, selectionStart } = event.target;
                digitsAfterCaret.current = text.slice(selectionStart ?? text.length).replace(/\D/g, '').length;
                const forwardDelete = (event.nativeEvent as InputEvent).inputType === 'deleteContentForward';
                setEdited(true);
                setLeft(false);
                // Also when the value stays the same (a letter, a space): React puts the text back and the caret must follow.
                setEdits((count) => count + 1);
                onChange(editPhoneField(view.text, text, { forwardDelete }));
            }}
            onBlur={(event) => {
                setLeft(true);
                onBlur?.(event);
            }}
            helperText={foreignHint && !forCode
                ? [helperText?.replace(/[^.!?]$/, '$&.'), t('phoneField.foreignHint')].filter(Boolean).join(' ')
                : helperText}
            error={error ?? (left && problem ? problem : undefined)}
        />
    );
});
