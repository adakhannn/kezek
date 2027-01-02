import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isPhoneIncomplete, phoneToSend } from '@shared-client/phoneInput';
import { takeLines, type TakeAsks } from '@shared-client/takeClient';

import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import PhoneField from '../../components/ui/PhoneField';
import Sheet from '../../components/ui/Sheet';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { newRequestId } from '../../lib/bookingRequest';
import { formatTime } from '../../utils/format';
import { queueErrorMessage, takeClient, type QueueCommandResult } from './queueApi';

const MAX_SERVICES = 5;

/**
 * «Принять клиента» (docs/WALK_IN_QUEUE.md §17), the website's TakeClientForm: the service, and a name or a phone if the client gives them;
 * the visit begins at once. When somebody waits, sits in the chair or has booked this time, the master reads it first and decides.
 */
export default function TakeClientSheet({
    visible, staffId, services, servicesLoading, servicesError, onRetryServices, timezone, onClose, onBegun, onCallFirst,
}: {
    visible: boolean;
    staffId: string;
    /** What the master performs, the most frequent first. */
    services: { key: string; label: string }[];
    servicesLoading?: boolean;
    servicesError?: boolean;
    onRetryServices?: () => void;
    timezone: string | null;
    onClose: () => void;
    onBegun: (result: QueueCommandResult) => void;
    /** «Позвать первого» instead: whoever waits has come earlier. `called`: they were called already, and the visit begins. */
    onCallFirst: (entryId: string, called: boolean) => void;
}) {
    const { t } = useLanguage();
    const [chosen, setChosen] = useState<string[]>([]);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [asks, setAsks] = useState<TakeAsks | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    // A retry of the same form keeps its number; any change, and every new opening, makes a new request.
    const requestId = useRef<string | null>(null);
    const only = services.length === 1 ? services[0].key : null;

    useEffect(() => {
        if (!visible) return;
        requestId.current = null;
        setChosen(only ? [only] : []);
        setName('');
        setPhone('');
        setAsks(null);
        setProblem(null);
    }, [visible, only]);

    const touched = () => { requestId.current = null; setAsks(null); setProblem(null); };
    const who = (client: string) => client || t('queue.walkInClient');

    const begin = async (confirmed: boolean) => {
        if (chosen.length === 0) { setProblem(t('queue.addSheet.selectService')); return; }
        if (isPhoneIncomplete(phone)) { setProblem(t('ui.phone.invalid')); return; }
        setProblem(null);
        setSaving(true);
        requestId.current ??= newRequestId();
        try {
            const answer = await takeClient(staffId, { service_ids: chosen, client_name: name.trim() || null, client_phone: phoneToSend(phone) || null }, confirmed, requestId.current);
            if (answer.asks) { setAsks(answer.asks); return; }
            onBegun(answer.begun);
        } catch (error) {
            setProblem(queueErrorMessage(error, t('queue.take.failed'), t));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Sheet visible={visible} onClose={() => { if (!saving) onClose(); }} title={t('queue.take.title')} contentStyle={styles.content} testID="take-client-sheet">
            <View style={styles.field}>
                <Text style={styles.label}>{t('queue.addSheet.services')}</Text>
                {servicesLoading ? <Text style={styles.muted}>{t('ops.desk.searching')}</Text> : servicesError ? (
                    <FeedbackBanner
                        variant="danger"
                        message={t('queue.servicesLoadError')}
                        compact
                        action={onRetryServices ? <Button title={t('cabinet.ui.retry')} onPress={onRetryServices} size="sm" variant="outline" /> : undefined}
                    />
                ) : services.length === 0 ? <Text style={styles.muted}>{t('queue.addSheet.noServices')}</Text> : (
                    <ChipGroup
                        multiple
                        layout="wrap"
                        options={services}
                        value={chosen}
                        onChange={(value) => { touched(); setChosen(value.slice(0, MAX_SERVICES)); }}
                        disabled={saving}
                        accessibilityLabel={t('queue.addSheet.services')}
                        testID="take-client-services"
                    />
                )}
            </View>
            <View>
                <FormField label={t('ops.desk.clientName')} value={name} onChangeText={(value) => { touched(); setName(value); }} autoCapitalize="words" maxLength={100} testID="take-client-name" />
                <PhoneField label={t('ops.desk.clientPhone')} value={phone} onChangeText={(value) => { touched(); setPhone(value); }} autoComplete="off" testID="take-client-phone" />
                <Text style={styles.muted}>{t('queue.take.contact')}</Text>
            </View>
            {problem ? <FeedbackBanner variant="danger" message={problem} compact /> : null}
            {asks ? (
                <FeedbackBanner
                    variant="warning"
                    message={takeLines(asks, who, (iso) => formatTime(iso, timezone)).map(({ key, values }) => t(key, values)).join('\n')}
                    compact
                />
            ) : null}
            <View style={styles.actions}>
                {asks?.waiting ? (
                    <Button title={t(asks.waiting.called ? 'queue.take.startFirst' : 'queue.take.callFirst', { name: who(asks.waiting.name) })} onPress={() => onCallFirst(asks.waiting!.entryId, asks.waiting!.called)} size="lg" fullWidth disabled={saving} testID="take-client-call-first" />
                ) : null}
                {asks ? (
                    <Button title={t('queue.take.anyway')} onPress={() => void begin(true)} variant={asks.waiting ? 'outline' : 'primary'} size="lg" fullWidth loading={saving} disabled={saving} testID="take-client-anyway" />
                ) : (
                    <Button title={t('queue.take.submit')} onPress={() => void begin(false)} size="lg" fullWidth loading={saving} disabled={saving || services.length === 0} testID="take-client-submit" />
                )}
            </View>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    content: { gap: space.lg, paddingBottom: space.lg },
    field: { gap: space.sm },
    label: { ...typeScale.overline, color: colors.text.secondary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    actions: { gap: space.sm },
});
