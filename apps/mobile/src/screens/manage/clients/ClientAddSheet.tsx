import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';
import { CLIENT_IMPORT_NAME_MAX, clientAddOutcome } from '@shared-client/clientImport';
import { normalizePhoneE164 } from '@shared-client/validation';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import PhoneField from '../../../components/ui/PhoneField';
import Sheet from '../../../components/ui/Sheet';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { clientImportFailure, importClients } from './clientsImport';

type FormError = { field: 'name' | 'phone' | null; text: string };

/**
 * The website's «Добавить клиента» in a sheet: a name and a phone before the first booking, sent as a load of one row.
 * A new and a known client both open as a card; the team's own number is refused.
 */
export default function ClientAddSheet({ visible, bizId, onClose, onAdded, onOpenCard }: {
    visible: boolean;
    bizId: string;
    onClose: () => void;
    onAdded: (key: string) => void;
    onOpenCard: (key: string) => void;
}) {
    const { t } = useLanguage();
    const phoneRef = useRef<TextInput>(null);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<FormError | null>(null);
    const [knownKey, setKnownKey] = useState<string | null>(null);

    const reset = () => {
        setName('');
        setPhone('');
        setError(null);
        setKnownKey(null);
    };
    const close = () => {
        if (busy) return;
        onClose();
        reset();
    };

    const submit = async () => {
        if (busy) return;
        const number = normalizePhoneE164(phone);
        setKnownKey(null);
        if (!name.trim()) return setError({ field: 'name', text: t('clientCard.add.error.name') });
        if (!number) return setError({ field: 'phone', text: t('clientCard.add.error.phone') });
        setBusy(true);
        setError(null);
        try {
            const outcome = clientAddOutcome(await importClients({ bizId, rows: [{ name: name.trim(), phone: number }], apply: true }));
            if (outcome === 'added') {
                reset();
                onAdded(`p:${number}`);
            } else if (outcome === 'existing') setKnownKey(`p:${number}`);
            else setError({ field: 'phone', text: t(outcome === 'team' ? 'clientCard.add.error.team' : 'clientCard.add.error.phone') });
        } catch (failure) {
            setError({ field: null, text: t(`clientCard.import.error.${clientImportFailure(failure)}`) });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet visible={visible} onClose={close} title={t('clientCard.add.title')} testID="client-add-sheet">
            <View>
                <FormField
                    label={t('clientCard.add.name')}
                    required
                    value={name}
                    onChangeText={(value) => { setName(value); if (error?.field === 'name') setError(null); }}
                    error={error?.field === 'name' ? error.text : undefined}
                    maxLength={CLIENT_IMPORT_NAME_MAX}
                    autoCapitalize="words"
                    autoComplete="off"
                    returnKeyType="next"
                    onSubmitEditing={() => phoneRef.current?.focus()}
                    testID="client-add-name"
                />
                <PhoneField
                    ref={phoneRef}
                    label={t('clientCard.add.phone')}
                    required
                    value={phone}
                    onChangeText={(value) => { setPhone(value); setKnownKey(null); if (error?.field === 'phone') setError(null); }}
                    error={error?.field === 'phone' ? error.text : undefined}
                    autoComplete="off"
                    testID="client-add-phone"
                />
                <View style={styles.actions}>
                    {error && error.field === null ? <FeedbackBanner variant="danger" message={error.text} compact /> : null}
                    {knownKey ? (
                        <>
                            <FeedbackBanner variant="info" message={t('clientCard.add.known')} compact />
                            <Button
                                title={t('clientCard.add.openCard')}
                                onPress={() => { reset(); onOpenCard(knownKey); }}
                                fullWidth
                                testID="client-add-open"
                            />
                        </>
                    ) : <Text style={styles.hint}>{t('clientCard.add.hint')}</Text>}
                    <Button
                        title={t('clientCard.add.submit')}
                        onPress={() => void submit()}
                        variant={knownKey ? 'outline' : 'primary'}
                        loading={busy}
                        disabled={busy}
                        fullWidth
                        testID="client-add-submit"
                    />
                </View>
            </View>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    actions: { gap: space.md },
    hint: { ...typeScale.caption, color: colors.text.secondary },
});
