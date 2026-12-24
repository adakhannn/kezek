import { useContext, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type TextInput } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';

import SegmentedTabs from '../../components/SegmentedTabs';
import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import PhoneField from '../../components/ui/PhoneField';
import Input from '../../components/ui/Input';
import { ListGroup } from '../../components/ui/ListRow';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { quickDeskClientPayload } from '../manage/bookings/quickDesk';
import { lookupClients, type LookupClient } from '../manage/clients/clientMerge';
import LookupResultRow from '../manage/clients/LookupResultRow';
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
export function accountClient(user: { id: string; phone: string | null; email: string | null }, query: string): QueueClient {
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
    /** Only the reception picks a client «Из базы» (POST /api/dashboard/clients/lookup is for managers). */
    allowAccount: boolean;
    /** The business whose clients «Из базы» searches (the reception). */
    bizId?: string;
    timezone?: string | null;
    /** «Открыть карточку» of a found client; the sheet closes first. */
    onOpenCard?: (key: string) => void;
    onSubmit: (input: { staffId: string | null; serviceIds: string[]; client: QueueClient }) => Promise<QueueEntry>;
    onAdded: (entry: QueueEntry) => void;
};

/** «Добавить в очередь»: master (reception), services the master performs, then who the client is. */
export default function AddToQueueSheet({
    visible, onClose, masters, servicesFor, servicesLoading, servicesError, onRetryServices, allowAccount, bizId, timezone, onOpenCard, onSubmit, onAdded,
}: Props) {
    const { t } = useLanguage();
    const insets = useContext(SafeAreaInsetsContext);
    const [master, setMaster] = useState<string | null>(null);
    const [serviceIds, setServiceIds] = useState<string[]>([]);
    const [mode, setMode] = useState<QueueClientMode>('none');
    const [searchQ, setSearchQ] = useState('');
    const [debouncedQ, setDebouncedQ] = useState('');
    const [selectedKey, setSelectedKey] = useState('');
    // A guest picked «Из базы» filled the name and phone: the ticket stays a guest ticket.
    const [guestPicked, setGuestPicked] = useState(false);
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
        setSelectedKey('');
        setGuestPicked(false);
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
        queryKey: ['queue-client-lookup', bizId, debouncedQ],
        queryFn: ({ signal }) => lookupClients(bizId as string, debouncedQ, signal),
        enabled: visible && allowAccount && !!bizId && mode === 'account' && !!debouncedQ,
    });
    const found: LookupClient[] = mode === 'account' && debouncedQ === searchQ.trim() ? search.data ?? [] : [];
    const searching = mode === 'account' && !!searchQ.trim() && (debouncedQ !== searchQ.trim() || search.isFetching);
    const selected = found.find((item) => item.id === selectedKey && item.kind === 'account' && !!item.accountId);
    const pick = (item: LookupClient) => {
        setError(null);
        if (item.kind === 'account') { setSelectedKey(item.id); return; }
        setMode('new');
        setName(item.name?.trim() ?? '');
        setPhone(item.phone ?? '');
        setFieldError(null);
        setGuestPicked(true);
    };

    const needsMaster = !!masters;
    const services = needsMaster && !master ? [] : servicesFor(needsMaster ? master : null);
    const chosen = serviceIds.filter((id) => services.some((service) => service.key === id));

    const submit = async () => {
        if (needsMaster && !master) { setError(t('queue.addSheet.selectMaster')); return; }
        if (chosen.length === 0) { setError(t('queue.addSheet.selectService')); return; }
        let client: QueueClient = {};
        if (mode === 'account') {
            if (!selected) { setError(t('ops.desk.errors.selectClient')); return; }
            client = accountClient({ id: selected.accountId as string, phone: selected.phone, email: selected.email }, debouncedQ);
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
                                onChange={(value) => { if (!saving) { setMode(value); setFieldError(null); setError(null); setGuestPicked(false); } }}
                                testID="queue-add-client-mode"
                            />
                            <Text style={styles.muted}>{t(clientHint)}</Text>
                            {mode === 'account' ? (
                                <>
                                    <Input
                                        value={searchQ}
                                        onChangeText={(value) => { setSearchQ(value); setSelectedKey(''); }}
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
                                            {found.map((item, index) => (
                                                <LookupResultRow
                                                    key={item.id}
                                                    item={item}
                                                    selected={item.id === selectedKey}
                                                    disabled={saving}
                                                    timeZone={timezone}
                                                    onPick={() => pick(item)}
                                                    onOpenCard={onOpenCard && item.isClient && item.key ? () => { onClose(); onOpenCard(item.key as string); } : undefined}
                                                    testID={`queue-add-found-${index}`}
                                                />
                                            ))}
                                        </ListGroup>
                                    ) : null}
                                </>
                            ) : null}
                            {mode === 'new' ? (
                                <View>
                                    {guestPicked ? <FeedbackBanner variant="info" message={t('clientCard.lookup.guestPicked')} compact /> : null}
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
                                    <PhoneField
                                        ref={phoneRef}
                                        label={t('ops.desk.clientPhone')}
                                        required
                                        value={phone}
                                        onChangeText={(value) => { setPhone(value); if (fieldError?.field === 'phone') setFieldError(null); }}
                                        error={fieldError?.field === 'phone' ? fieldError.message : undefined}
                                        autoComplete="off"
                                        testID="queue-add-phone"
                                    />
                                </View>
                            ) : null}
                        </View>
                    </ScrollView>
                    {/* Next to the button that was pressed: at the top of a long form the answer would be scrolled away. */}
                    {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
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
    confirm: { flex: 1 },
});
