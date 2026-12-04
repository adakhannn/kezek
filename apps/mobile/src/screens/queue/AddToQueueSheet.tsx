import { useContext, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type TextInput } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';

import SegmentedTabs from '../../components/SegmentedTabs';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import Input from '../../components/ui/Input';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { searchClients, type FoundUser } from '../manage/bookings/bookingsData';
import { quickDeskClientPayload } from '../manage/bookings/quickDesk';
import { queueErrorMessage, type QueueClient, type QueueEntry } from './queueApi';

export const ANY_MASTER = 'any';
const MAX_SERVICES = 5;
const SEARCH_DELAY_MS = 500;

export type QueueClientMode = 'none' | 'account' | 'new';
export type SheetOption = { key: string; label: string };

/**
 * The account is sent with the contact it was found by (the server refuses an account without it,
 * walk_in_client_unknown): an e-mail query as client_email, a phone query as client_phone; a name query uses the
 * account's own phone, else its e-mail.
 */
export function accountClient(user: FoundUser, query: string): QueueClient {
    const q = query.trim();
    if (q.includes('@')) return { client_id: user.id, client_email: q };
    if ((q.match(/\d/g) ?? []).length >= 7) return { client_id: user.id, client_phone: q };
    if (user.phone) return { client_id: user.id, client_phone: user.phone };
    return { client_id: user.id, client_email: user.email };
}

type Props = {
    visible: boolean;
    onClose: () => void;
    /** The reception picks a master or «Любой мастер»; the master adds to their own queue (no choice). */
    masters?: SheetOption[];
    /** The services the chosen master performs (`ANY_MASTER` for any master). */
    servicesFor: (masterKey: string | null) => SheetOption[];
    servicesLoading?: boolean;
    servicesError?: boolean;
    onRetryServices?: () => void;
    /** Only the reception links an account (GET /api/users/search is for managers). */
    allowAccount: boolean;
    onSubmit: (input: { staffId: string | null; serviceIds: string[]; client: QueueClient }) => Promise<QueueEntry>;
    onAdded: (entry: QueueEntry) => void;
};

/** «Добавить в очередь»: master (reception), services the master performs, then who the client is. */
export default function AddToQueueSheet({
    visible, onClose, masters, servicesFor, servicesLoading, servicesError, onRetryServices, allowAccount, onSubmit, onAdded,
}: Props) {
    const { t } = useLanguage();
    const insets = useContext(SafeAreaInsetsContext);
    const [master, setMaster] = useState<string | null>(null);
    const [serviceIds, setServiceIds] = useState<string[]>([]);
    const [mode, setMode] = useState<QueueClientMode>('none');
    const [searchQ, setSearchQ] = useState('');
    const [debouncedQ, setDebouncedQ] = useState('');
    const [selectedId, setSelectedId] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [fieldError, setFieldError] = useState<{ field: 'name' | 'phone'; message: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const nameRef = useRef<TextInput>(null);
    const phoneRef = useRef<TextInput>(null);

    useEffect(() => {
        if (!visible) return;
        setMaster(masters && masters.length === 1 ? masters[0].key : null);
        setServiceIds([]);
        setMode('none');
        setSearchQ('');
        setDebouncedQ('');
        setSelectedId('');
        setName('');
        setPhone('');
        setFieldError(null);
        setError(null);
        // Reset only when the sheet opens; the board refreshing behind it keeps the form.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    useEffect(() => {
        const next = searchQ.trim();
        const timer = setTimeout(() => setDebouncedQ(next), next ? SEARCH_DELAY_MS : 0);
        return () => clearTimeout(timer);
    }, [searchQ]);
    const search = useQuery({
        queryKey: ['queue-client-search', debouncedQ],
        queryFn: ({ signal }) => searchClients(debouncedQ, signal),
        enabled: visible && allowAccount && mode === 'account' && !!debouncedQ,
    });
    const found: FoundUser[] = mode === 'account' && debouncedQ === searchQ.trim() ? search.data ?? [] : [];
    const searching = mode === 'account' && !!searchQ.trim() && (debouncedQ !== searchQ.trim() || search.isFetching);
    const selected = found.find((user) => user.id === selectedId);

    const needsMaster = !!masters;
    const services = needsMaster && !master ? [] : servicesFor(needsMaster ? master : null);
    const chosen = serviceIds.filter((id) => services.some((service) => service.key === id));

    const submit = async () => {
        if (needsMaster && !master) { setError(t('queue.addSheet.selectMaster')); return; }
        if (chosen.length === 0) { setError(t('queue.addSheet.selectService')); return; }
        let client: QueueClient = {};
        if (mode === 'account') {
            if (!selected) { setError(t('ops.desk.errors.selectClient')); return; }
            client = accountClient(selected, debouncedQ);
        } else if (mode === 'new') {
            const checked = quickDeskClientPayload({
                mode: 'new', selectedClientId: '', foundUsers: [], searchLoading: false, newClientName: name, newClientPhone: phone,
            }, t);
            if (!checked.ok) {
                if (checked.field) {
                    setFieldError({ field: checked.field, message: checked.error });
                    (checked.field === 'name' ? nameRef : phoneRef).current?.focus();
                } else setError(checked.error);
                return;
            }
            client = { client_name: checked.payload.clientName, client_phone: checked.payload.clientPhone };
        }
        setError(null);
        setFieldError(null);
        setSaving(true);
        try {
            const entry = await onSubmit({ staffId: needsMaster && master !== ANY_MASTER ? master : null, serviceIds: chosen, client });
            onAdded(entry);
            onClose();
        } catch (submitError) {
            setError(queueErrorMessage(submitError, t('queue.addError'), t));
        } finally {
            setSaving(false);
        }
    };

    const clientHint = mode === 'none' ? 'queue.addSheet.clientNoneHint' : mode === 'account' ? 'queue.addSheet.clientAccountHint' : 'queue.addSheet.clientNewHint';

    return (
        <Modal visible={visible} animationType="slide" transparent onRequestClose={saving ? undefined : onClose}>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={saving ? undefined : onClose} accessibilityRole="button" accessibilityLabel={t('queue.cancel')} />
                <View style={[styles.sheet, { paddingBottom: space.lg + (insets?.bottom ?? 0) }]}>
                    <View style={styles.handle} />
                    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="queue-add-sheet">
                        <Text style={styles.title} accessibilityRole="header">{t('queue.addSheet.title')}</Text>
                        {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}

                        {masters ? (
                            <View style={styles.field}>
                                <Text style={styles.label}>{t('queue.addSheet.master')}</Text>
                                {masters.length === 0 ? <Text style={styles.muted}>{t('queue.addSheet.noMasters')}</Text> : (
                                    <ChipGroup
                                        options={[{ key: ANY_MASTER, label: t('queue.addSheet.anyMaster') }, ...masters]}
                                        value={master}
                                        onChange={(value) => { setMaster(value); setServiceIds([]); setError(null); }}
                                        disabled={saving}
                                        accessibilityLabel={t('queue.addSheet.master')}
                                        testID="queue-add-master"
                                    />
                                )}
                            </View>
                        ) : null}

                        {!needsMaster || master ? (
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
                                    <>
                                        <ChipGroup
                                            multiple
                                            layout="wrap"
                                            options={services}
                                            value={chosen}
                                            onChange={(value) => { setServiceIds(value.slice(0, MAX_SERVICES)); setError(null); }}
                                            disabled={saving}
                                            accessibilityLabel={t('queue.addSheet.services')}
                                            testID="queue-add-services"
                                        />
                                        <Text style={styles.muted}>{t('queue.addSheet.servicesHint')}</Text>
                                    </>
                                )}
                            </View>
                        ) : null}

                        <View style={styles.field}>
                            <Text style={styles.label}>{t('queue.addSheet.client')}</Text>
                            <SegmentedTabs
                                tabs={[
                                    { key: 'none', label: t('queue.addSheet.clientNone') },
                                    ...(allowAccount ? [{ key: 'account' as const, label: t('queue.addSheet.clientAccount') }] : []),
                                    { key: 'new', label: t('queue.addSheet.clientNew') },
                                ]}
                                value={mode}
                                onChange={(value) => { if (!saving) { setMode(value); setFieldError(null); setError(null); } }}
                                testID="queue-add-client-mode"
                            />
                            <Text style={styles.muted}>{t(clientHint)}</Text>
                            {mode === 'account' ? (
                                <>
                                    <Input
                                        value={searchQ}
                                        onChangeText={(value) => { setSearchQ(value); setSelectedId(''); }}
                                        placeholder={t('ops.desk.searchPlaceholder')}
                                        accessibilityLabel={t('ops.desk.searchPlaceholder')}
                                        leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />}
                                        autoCapitalize="none"
                                        autoCorrect={false}
                                        containerStyle={styles.flush}
                                        testID="queue-add-search"
                                    />
                                    {searching ? <Text style={styles.muted}>{t('ops.desk.searching')}</Text> : null}
                                    {search.error && !searching ? <Text style={[styles.muted, styles.danger]}>{t('ops.desk.errors.searchFailed')}</Text> : null}
                                    {!searching && !search.error && debouncedQ && found.length === 0 ? <Text style={styles.muted}>{t('ops.desk.notFound')}</Text> : null}
                                    {found.length > 0 ? (
                                        <ListGroup>
                                            {found.map((user) => (
                                                <ListRow
                                                    key={user.id}
                                                    leading={<Avatar name={user.full_name} size={40} ring={user.id === selectedId} />}
                                                    title={user.full_name}
                                                    subtitle={[user.phone, user.email].filter(Boolean).join(' · ') || undefined}
                                                    trailing={user.id === selectedId ? <Ionicons name="checkmark-circle" size={22} color={colors.tone.success.fg} /> : undefined}
                                                    chevron={false}
                                                    onPress={() => setSelectedId(user.id)}
                                                    disabled={saving}
                                                    testID={`queue-add-found-${user.id}`}
                                                />
                                            ))}
                                        </ListGroup>
                                    ) : null}
                                </>
                            ) : null}
                            {mode === 'new' ? (
                                <View>
                                    <FormField
                                        ref={nameRef}
                                        label={t('ops.desk.clientName')}
                                        required
                                        value={name}
                                        onChangeText={(value) => { setName(value); if (fieldError?.field === 'name') setFieldError(null); }}
                                        error={fieldError?.field === 'name' ? fieldError.message : undefined}
                                        autoCapitalize="words"
                                        returnKeyType="next"
                                        onSubmitEditing={() => phoneRef.current?.focus()}
                                        testID="queue-add-name"
                                    />
                                    <FormField
                                        ref={phoneRef}
                                        label={t('ops.desk.clientPhone')}
                                        required
                                        value={phone}
                                        onChangeText={(value) => { setPhone(value); if (fieldError?.field === 'phone') setFieldError(null); }}
                                        error={fieldError?.field === 'phone' ? fieldError.message : undefined}
                                        placeholder="+996"
                                        keyboardType="phone-pad"
                                        testID="queue-add-phone"
                                    />
                                </View>
                            ) : null}
                        </View>
                    </ScrollView>
                    <View style={styles.buttons}>
                        <View style={styles.cancel}>
                            <Button title={t('queue.cancel')} onPress={onClose} variant="outline" size="lg" disabled={saving} fullWidth />
                        </View>
                        <View style={styles.confirm}>
                            <Button
                                title={saving ? t('queue.addSheet.submitting') : t('queue.addSheet.submit')}
                                onPress={() => void submit()}
                                size="lg"
                                loading={saving}
                                disabled={saving}
                                fullWidth
                                testID="queue-add-submit"
                            />
                        </View>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '90%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.xxl,
        borderTopRightRadius: radii.xxl,
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        gap: space.lg,
    },
    handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: radii.pill, backgroundColor: colors.fill.track },
    content: { gap: space.lg },
    title: { ...typeScale.headline, color: colors.text.primary },
    field: { gap: space.sm },
    label: { ...typeScale.overline, color: colors.text.secondary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    danger: { color: colors.tone.danger.fg },
    flush: { marginBottom: 0 },
    buttons: { flexDirection: 'row', gap: space.md },
    cancel: { flex: 1 },
    confirm: { flex: 2 },
});
