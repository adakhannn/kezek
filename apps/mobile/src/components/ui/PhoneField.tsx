import { forwardRef, useImperativeHandle, useRef, useState, type ComponentProps } from 'react';
import type { TextInput } from 'react-native';
import { LOCAL_PHONE_PLACEHOLDER, LOCAL_PHONE_PREFIX, editPhoneField, isPhoneIncomplete, phoneFieldView } from '@shared-client/phoneInput';

import { useLanguage } from '../../i18n';
import FormField from './FormField';

type PhoneFieldProps = Omit<ComponentProps<typeof FormField>, 'value' | 'onChangeText' | 'placeholder' | 'keyboardType' | 'prefix' | 'onPrefixPress' | 'maxLength'> & {
    /** The saved or typed number; a saved value is never rewritten until the person edits it. */
    value: string;
    /** Gets `+996…` (or `+7…`) as typed so far, '' for an empty field. */
    onChangeText: (value: string) => void;
    /** The line «another country: start with +»; off where the field next to it has said it. */
    foreignHint?: boolean;
    /** A WhatsApp code is sent here, and only +996 gets one (whatsAppOtpLimits): no word about other countries. */
    forCode?: boolean;
};

/**
 * The only phone field of the app, the website's PhoneField: «+996» is already there and the person types
 * 9 digits; a number of another country starts with «+». The rules live in @shared-client/phoneInput.
 * An unfinished number is reported when the person leaves the field.
 */
const PhoneField = forwardRef<TextInput, PhoneFieldProps>(function PhoneField(
    { value, onChangeText, foreignHint = true, forCode = false, hint, error, label, autoComplete = 'tel', onBlur, accessibilityLabel, ...props },
    ref,
) {
    const { t } = useLanguage();
    const input = useRef<TextInput>(null);
    useImperativeHandle(ref, () => input.current as TextInput);
    const [edited, setEdited] = useState(false);
    const [left, setLeft] = useState(false);
    const view = phoneFieldView(value);
    const problem = edited && left && isPhoneIncomplete(value)
        ? t(view.local ? (forCode ? 'ui.phone.invalidLocal' : 'ui.phone.invalid') : 'ui.phone.invalidForeign')
        : undefined;

    return (
        <FormField
            {...props}
            ref={input}
            label={label}
            accessibilityLabel={[accessibilityLabel ?? label, view.local ? LOCAL_PHONE_PREFIX : ''].filter(Boolean).join(', ')}
            value={view.text}
            onChangeText={(text) => {
                setEdited(true);
                setLeft(false);
                onChangeText(editPhoneField(view.text, text));
            }}
            onBlur={(event) => {
                setLeft(true);
                onBlur?.(event);
            }}
            prefix={view.local ? LOCAL_PHONE_PREFIX : undefined}
            onPrefixPress={() => input.current?.focus()}
            placeholder={LOCAL_PHONE_PLACEHOLDER}
            keyboardType="phone-pad"
            textContentType={autoComplete === 'tel' ? 'telephoneNumber' : 'none'}
            autoComplete={autoComplete}
            autoCorrect={false}
            hint={foreignHint && !forCode ? [hint?.replace(/[^.!?]$/, '$&.'), t('ui.phone.foreignHint')].filter(Boolean).join(' ') : hint}
            error={error ?? problem}
        />
    );
});

export default PhoneField;
