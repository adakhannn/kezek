import { useMemo, useState, type ComponentProps } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { isPhoneIncomplete, readablePhone } from '@shared-client/phoneInput';
import { BUSINESS_AUDIENCES, type BusinessAudience } from '@shared-client/audience';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField, { FieldGroup } from '../../../components/ui/FormField';
import PhoneField from '../../../components/ui/PhoneField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import Section from '../../../components/ui/Section';
import { RadioRow } from '../../../components/ui/SelectionRow';
import { MIN_TOUCH_TARGET } from '../../../constants/accessibility';
import { colors } from '../../../constants/colors';
import { layout, radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import { supabase } from '../../../lib/supabase';
import type { RootStackParamList } from '../../../navigation/types';
import WalkInQueueSettingsForm from '../../queue/WalkInQueueSettingsForm';
import { LoadError } from '../opsKit/ui';
import { ClientAssistantSettingsSection } from './ClientAssistantSettingsSection';
import { catalogApi, catalogKeys, type BusinessSettings, type ContactFields } from './catalogApi';
import { BusinessProfileForm } from './BusinessProfileForm';
import { BusinessCoverForm } from './BusinessCoverForm';
import { apiErrorBody, catalogErrorText } from './catalogErrors';
import { BookingCancelSettingsSection } from './BookingCancelSettingsSection';
import { QueryState } from './catalogUi';
import { ReturnReminderSettingsSection } from './ReturnReminderSettingsSection';
import { timeZoneLabel, timeZoneOptions } from './settings';
import { WeeklyDigestSettingsSection } from './WeeklyDigestSettingsSection';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageSettings'>;
type Message = { variant: 'success' | 'danger'; text: string } | null;

/** The website's /dashboard/settings: the business's public contacts and its time zone (owner only). */
export default function BusinessSettingsScreen({ navigation, route }: Props) {
    const { bizId, bizName, tz } = route.params;
    const { t } = useLanguage();
    const query = useQuery({ queryKey: catalogKeys.settings(bizId), queryFn: () => catalogApi.settings(bizId) });

    // 403: the page's own "no access" notice, not a load error.
    if (getApiErrorStatus(query.error) === 403) {
        return (
            <Screen>
                <FeedbackBanner
                    variant="danger"
                    title={t('catalog.business.contactSettings.noAccessTitle')}
                    message={t('catalog.business.contactSettings.noAccessDescription')}
                />
            </Screen>
        );
    }

    return (
        <QueryState query={query} skeleton="form">
            {(settings) => (
                <Screen keyboard testID="manage-settings-screen">
                    {/* The header says "Настройки": one muted line names the business. */}
                    <ScreenIntro>{bizName || t('catalog.business.contactSettings.selectedBusiness')}</ScreenIntro>
                    {/* «Разделы» (docs/BUSINESS_SECTIONS.md): the first block, as on the website. */}
                    <ListGroup>
                        <ListRow
                            icon="apps-outline"
                            title={t('sections.title')}
                            subtitle={t('sections.cardDescription')}
                            subtitleNumberOfLines={3}
                            onPress={() => navigation.navigate('ManageSections', { bizId, bizName, tz: tz ?? null })}
                            testID="settings-open-sections"
                        />
                    </ListGroup>
                    <BusinessProfileForm bizId={bizId} bizName={bizName ?? null} initial={settings} />
                    <BusinessCoverForm bizId={bizId} initial={settings} />
                    <ContactsForm bizId={bizId} initial={settings} />
                    {settings.audience ? <AudienceForm bizId={bizId} initial={settings.audience} /> : null}
                    <TimeZoneForm bizId={bizId} initial={settings.tz} />
                    <ShiftLocationForm bizId={bizId} initial={settings.shift_open_radius_m === undefined ? 300 : settings.shift_open_radius_m} />
                    {/* An older server does not read the queue settings: no block rather than a wrong «Выключена». */}
                    {settings.walk_in_queue ? <WalkInQueueSettingsForm bizId={bizId} initial={settings.walk_in_queue} /> : null}
                    {/* Not read: no fields, so nothing can be saved over the real settings. */}
                    {settings.walk_in_queue === null ? (
                        <Section title={t('queue.settings.title')} testID="settings-walk-in-queue-failed">
                            <LoadError title={t('queue.settings.loadError')} onRetry={() => void query.refetch()} compact />
                        </Section>
                    ) : null}
                    {typeof settings.review_requests_enabled === 'boolean' ? (
                        <SwitchSettingForm
                            bizId={bizId}
                            initial={settings.review_requests_enabled}
                            field="review_requests_enabled"
                            patchKey="reviewRequests"
                            sectionTitle={t('ratings.reviewRequests.settingsTitle')}
                            title={t('ratings.reviewRequests.setting')}
                            subtitle={t('ratings.reviewRequests.settingHint')}
                            icon="star-outline"
                            testID="settings-review-requests"
                        />
                    ) : null}
                    {/* Its own read decides: hidden while the feature is off or the server is older. */}
                    <ReturnReminderSettingsSection bizId={bizId} />
                    {/* «Чат-запись для клиентов» (AI v3): its own read; hidden while it loads and on an older server. */}
                    <ClientAssistantSettingsSection
                        bizId={bizId}
                        tz={tz ?? settings.tz}
                        onOpenBilling={() => navigation.navigate('ManageBilling', { bizId, bizName, tz: tz ?? null })}
                    />
                    {/* «Кто может отменять записи клиентов»: its own read; hidden while it loads and on an older server. */}
                    <BookingCancelSettingsSection bizId={bizId} />
                    {/* «Итоги недели на почту»: its own read; hidden while it loads and on an older server. */}
                    <WeeklyDigestSettingsSection bizId={bizId} />
                    {typeof settings.ranking_opt_out === 'boolean' ? (
                        <SwitchSettingForm
                            bizId={bizId}
                            initial={settings.ranking_opt_out}
                            field="ranking_opt_out"
                            patchKey="rankingOptOut"
                            sectionTitle={t('ratings.settings.title')}
                            title={t('ratings.settings.optOut')}
                            subtitle={t('ratings.settings.optOutHint')}
                            icon="trophy-outline"
                            testID="settings-ranking"
                            switchTestID="settings-ranking-opt-out"
                        />
                    ) : null}
                </Screen>
            )}
        </QueryState>
    );
}

const FIELDS: { field: keyof ContactFields; label: 'catalog.business.contactSettings.phone' | 'catalog.business.contactSettings.whatsapp' | 'catalog.business.contactSettings.email' | 'catalog.business.contactSettings.website'; hint?: 'catalog.business.contactSettings.phoneHint' | 'catalog.business.contactSettings.whatsappHint' | 'catalog.business.contactSettings.websiteHint'; placeholder?: string; keyboard: 'phone-pad' | 'email-address' | 'url' }[] = [
    { field: 'contact_phone', label: 'catalog.business.contactSettings.phone', hint: 'catalog.business.contactSettings.phoneHint', keyboard: 'phone-pad' },
    { field: 'contact_whatsapp', label: 'catalog.business.contactSettings.whatsapp', hint: 'catalog.business.contactSettings.whatsappHint', keyboard: 'phone-pad' },
    { field: 'contact_email', label: 'catalog.business.contactSettings.email', placeholder: 'hello@example.com', keyboard: 'email-address' },
    { field: 'website_url', label: 'catalog.business.contactSettings.website', hint: 'catalog.business.contactSettings.websiteHint', placeholder: 'https://example.com', keyboard: 'url' },
];

function contactsFrom(data: Partial<ContactFields> | null | undefined): Record<keyof ContactFields, string> {
    return {
        contact_phone: data?.contact_phone ?? '',
        contact_whatsapp: data?.contact_whatsapp ?? '',
        contact_email: data?.contact_email ?? '',
        website_url: data?.website_url ?? '',
    };
}

type KnownNumber = { phone: string; label: string };

/** One press instead of typing a number Kelchi knows already. */
function NumberOffer({ known, onTake, testID }: { known: KnownNumber | null; onTake: (phone: string) => void; testID: string }) {
    return known ? <Button title={known.label} onPress={() => onTake(known.phone)} variant="outline" size="sm" style={styles.offer} testID={testID} /> : null;
}

/** The phone of the owner's own profile. */
async function readOwnPhone(): Promise<string | null> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return null;
    const { data, error } = await supabase.from('profiles').select('phone').eq('id', session.user.id).maybeSingle();
    if (error) throw error;
    return (data as { phone: string | null } | null)?.phone ?? null;
}

function ContactsForm({ bizId, initial }: { bizId: string; initial: BusinessSettings }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [form, setForm] = useState(() => contactsFrom(initial));
    // Offered while the business has none; when it cannot be read there is simply no button.
    const { data: ownPhone } = useQuery({ queryKey: ['own-phone'], queryFn: readOwnPhone, enabled: !initial.contact_phone });
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message>(null);

    const save = async () => {
        const savedForm = contactsFrom(initial);
        const unfinished = (['contact_phone', 'contact_whatsapp'] as const)
            .some((field) => form[field] !== savedForm[field] && isPhoneIncomplete(form[field]));
        if (unfinished) {
            setMessage({ variant: 'danger', text: t('ui.phone.invalid') });
            return;
        }
        setSaving(true);
        setMessage(null);
        try {
            const saved = await catalogApi.saveSettings(bizId, form);
            setForm(contactsFrom(saved));
            queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && saved ? { ...current, ...saved } : current);
            setMessage({ variant: 'success', text: t('catalog.business.contactSettings.saved') });
        } catch (error) {
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('catalog.business.contactSettings.saveError'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    const offer = (field: keyof ContactFields): KnownNumber | null => {
        if (form[field]) return null;
        if (field === 'contact_phone') return ownPhone ? { phone: ownPhone, label: t('catalog.business.contactSettings.useMine', { phone: readablePhone(ownPhone) }) } : null;
        return form.contact_phone && !isPhoneIncomplete(form.contact_phone)
            ? { phone: form.contact_phone, label: t('catalog.business.contactSettings.sameNumber') }
            : null;
    };

    return (
        <View style={styles.block}>
            {/* A page section like «Часовой пояс» below, not a small form eyebrow. */}
            <Section title={t('catalog.business.contactSettings.heading')} caption={t('catalog.business.contactSettings.description')}>
                <FieldGroup>
                    {FIELDS.map(({ field, label, hint, placeholder, keyboard }) => (keyboard === 'phone-pad' ? (
                        <View key={field}>
                            <PhoneField
                                label={t(label)}
                                value={form[field]}
                                onChangeText={(value) => setForm((current) => ({ ...current, [field]: value }))}
                                hint={hint ? t(hint) : undefined}
                                foreignHint={field === 'contact_phone'}
                                autoComplete="off"
                                testID={`settings-${field}`}
                            />
                            <NumberOffer known={offer(field)} onTake={(phone) => setForm((current) => ({ ...current, [field]: phone }))} testID={`settings-${field}-offer`} />
                        </View>
                    ) : (
                        <FormField
                            key={field}
                            label={t(label)}
                            value={form[field]}
                            onChangeText={(value) => setForm((current) => ({ ...current, [field]: value }))}
                            placeholder={placeholder}
                            hint={hint ? t(hint) : undefined}
                            keyboardType={keyboard}
                            autoCapitalize="none"
                            autoCorrect={false}
                            testID={`settings-${field}`}
                        />
                    )))}
                </FieldGroup>
            </Section>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Button title={t('catalog.business.contactSettings.save')} onPress={() => void save()} loading={saving} fullWidth />
        </View>
    );
}

type SwitchSettingProps = {
    bizId: string;
    initial: boolean;
    field: 'ranking_opt_out' | 'review_requests_enabled';
    patchKey: 'rankingOptOut' | 'reviewRequests';
    sectionTitle: string;
    title: string;
    subtitle: string;
    icon: ComponentProps<typeof ListRow>['icon'];
    testID: string;
    switchTestID?: string;
};

/**
 * One switch of the business saved at once (POST /api/dashboard/contact-settings), as the website's forms:
 * «Не участвовать в рейтинге лучших мастеров» (businesses.ranking_opt_out, docs/RATINGS_V2.md §3: the whole
 * salon stays out of the masters ranking) and «Просить клиентов оставить отзыв»
 * (businesses.review_requests_enabled, docs/REVIEW_REQUESTS.md: on by default).
 */
function SwitchSettingForm({ bizId, initial, field, patchKey, sectionTitle, title, subtitle, icon, testID, switchTestID }: SwitchSettingProps) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [optOut, setOptOut] = useState(initial);
    // Changed on the «Разделы» screen meanwhile: the same value, shown here too.
    const [shown, setShown] = useState(initial);
    if (shown !== initial) {
        setShown(initial);
        setOptOut(initial);
    }
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message>(null);

    const save = async (next: boolean) => {
        const previous = optOut;
        setOptOut(next);
        setSaving(true);
        setMessage(null);
        try {
            await catalogApi.saveSettings(bizId, { [patchKey]: next });
            queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, [field]: next });
            // The overview's «Ваши мастера в рейтинге Kelchi» reads it again.
            void queryClient.invalidateQueries({ queryKey: catalogKeys.all(bizId) });
            setMessage({ variant: 'success', text: t('ratings.settings.saved') });
        } catch (error) {
            setOptOut(previous);
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('ratings.settings.error'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={sectionTitle} testID={testID}>
            <ListGroup>
                <ListRow
                    icon={icon}
                    title={title}
                    subtitle={subtitle}
                    numberOfLines={3}
                    subtitleNumberOfLines={6}
                    switchValue={optOut}
                    onSwitchChange={(value) => void save(value)}
                    disabled={saving}
                    testID={switchTestID ?? `${testID}-switch`}
                />
            </ListGroup>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
        </Section>
    );
}

const AUDIENCE_OPTION_KEYS: Record<BusinessAudience, MobileI18nKey> = {
    women: 'audience.option.women',
    men: 'audience.option.men',
    all: 'audience.option.all',
};

/**
 * «Для кого салон» (businesses.audience, docs/AUDIENCE_SPLIT.md), as the website's
 * BusinessAudienceSettingsForm: clients who picked the other side do not see the salon in the
 * catalog; booking itself is never refused.
 */
function AudienceForm({ bizId, initial }: { bizId: string; initial: BusinessAudience }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [audience, setAudience] = useState<BusinessAudience>(initial);
    const [saved, setSaved] = useState<BusinessAudience>(initial);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message>(null);

    const save = async () => {
        setSaving(true);
        setMessage(null);
        try {
            await catalogApi.saveSettings(bizId, { audience });
            setSaved(audience);
            queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, audience });
            // The service forms show «Для кого услуга» by the salon's side: they read it again.
            void queryClient.invalidateQueries({ queryKey: catalogKeys.all(bizId) });
            setMessage({ variant: 'success', text: t('catalog.business.audience.saved') });
        } catch (error) {
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('catalog.business.audience.saveError'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={t('catalog.business.audience.heading')} caption={t('catalog.business.audience.hint')} testID="settings-audience">
            <ListGroup>
                {BUSINESS_AUDIENCES.map((value) => (
                    <RadioRow
                        key={value}
                        label={t(AUDIENCE_OPTION_KEYS[value])}
                        selected={audience === value}
                        onSelect={() => { setAudience(value); setMessage(null); }}
                        testID={`settings-audience-${value}`}
                    />
                ))}
            </ListGroup>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Button
                title={t('catalog.business.audience.save')}
                onPress={() => void save()}
                loading={saving}
                disabled={audience === saved}
                variant="outline"
                fullWidth
                testID="settings-audience-save"
            />
        </Section>
    );
}

/** Radii the owner picks from; the database accepts 50..5000 metres. */
const SHIFT_OPEN_RADII = [100, 200, 300, 500, 1000];

/**
 * Masters open the day's shift only near their branch (20261208090000): the radius, or off. The
 * website's /dashboard/settings has the same setting.
 */
function ShiftLocationForm({ bizId, initial }: { bizId: string; initial: number | null }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [radius, setRadius] = useState<number | null>(initial);
    const [saved, setSaved] = useState<number | null>(initial);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message>(null);
    const options = initial === null || SHIFT_OPEN_RADII.includes(initial) ? SHIFT_OPEN_RADII : [...SHIFT_OPEN_RADII, initial].sort((a, b) => a - b);

    const save = async () => {
        setSaving(true);
        setMessage(null);
        try {
            await catalogApi.saveSettings(bizId, { shift_open_radius_m: radius });
            setSaved(radius);
            queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, shift_open_radius_m: radius });
            setMessage({ variant: 'success', text: t('catalog.business.shiftLocation.saved') });
        } catch (error) {
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('catalog.business.shiftLocation.saveError'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={t('catalog.business.shiftLocation.heading')} caption={t('catalog.business.shiftLocation.description')}>
            <ListGroup>
                {options.map((value) => (
                    <RadioRow
                        key={value}
                        label={t('catalog.business.shiftLocation.radius', { value: String(value) })}
                        selected={radius === value}
                        onSelect={() => setRadius(value)}
                        testID={`shift-radius-${value}`}
                    />
                ))}
                <RadioRow
                    label={t('catalog.business.shiftLocation.off')}
                    selected={radius === null}
                    onSelect={() => setRadius(null)}
                    testID="shift-radius-off"
                />
            </ListGroup>
            <Text style={styles.hint}>{t('catalog.business.shiftLocation.hint')}</Text>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Button
                title={t('catalog.business.shiftLocation.save')}
                onPress={() => void save()}
                loading={saving}
                disabled={radius === saved}
                variant="outline"
                fullWidth
                testID="shift-location-save"
            />
        </Section>
    );
}

function TimeZoneForm({ bizId, initial }: { bizId: string; initial: string }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [tz, setTz] = useState(initial);
    const [saved, setSaved] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [picking, setPicking] = useState(false);
    const [message, setMessage] = useState<Message>(null);
    const options = useMemo(() => timeZoneOptions(saved), [saved]);

    const save = async () => {
        setSaving(true);
        setMessage(null);
        try {
            const result = await catalogApi.saveSettings(bizId, { tz });
            const next = typeof result?.tz === 'string' ? result.tz : tz;
            setTz(next);
            setSaved(next);
            queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, tz: next });
            setMessage({ variant: 'success', text: t('catalog.business.timeZoneSettings.saved') });
        } catch (error) {
            setMessage({
                variant: 'danger',
                text: apiErrorBody(error)?.error === 'tz_has_future_bookings'
                    ? t('catalog.business.timeZoneSettings.futureBookings')
                    : getApiErrorStatus(error) === undefined
                        ? t('catalog.business.contactSettings.networkError')
                        : catalogErrorText(error, t('catalog.business.timeZoneSettings.saveError'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={t('catalog.business.timeZoneSettings.heading')} caption={t('catalog.business.timeZoneSettings.description')}>
            <ListGroup>
                <ListRow
                    icon="globe-outline"
                    title={timeZoneLabel(tz)}
                    subtitle={t('catalog.business.timeZoneSettings.label')}
                    onPress={() => setPicking(true)}
                    accessibilityHint={t('catalog.app.chooseTimeZone')}
                    testID="settings-tz"
                />
            </ListGroup>
            <Text style={styles.hint}>{t('catalog.business.timeZoneSettings.hint')}</Text>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Button
                title={t('catalog.business.timeZoneSettings.save')}
                onPress={() => void save()}
                loading={saving}
                disabled={tz === saved}
                variant="outline"
                fullWidth
            />
            <Modal visible={picking} animationType="slide" transparent onRequestClose={() => setPicking(false)}>
                <View style={styles.overlay}>
                    <View style={styles.sheet}>
                        <View style={styles.sheetHeader}>
                            <Text style={styles.sheetTitle} accessibilityRole="header">{t('catalog.app.chooseTimeZone')}</Text>
                            <Pressable
                                onPress={() => setPicking(false)}
                                accessibilityRole="button"
                                accessibilityLabel={t('catalog.common.cancel')}
                                style={({ pressed }) => [styles.close, pressed ? styles.pressed : null]}
                            >
                                <Ionicons name="close" size={22} color={colors.text.primary} />
                            </Pressable>
                        </View>
                        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetList}>
                            {options.map((zone) => (
                                <RadioRow
                                    key={zone}
                                    label={timeZoneLabel(zone)}
                                    selected={zone === tz}
                                    onSelect={() => { setTz(zone); setPicking(false); setMessage(null); }}
                                    testID={`tz-${zone}`}
                                />
                            ))}
                        </ScrollView>
                    </View>
                </View>
            </Modal>
        </Section>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.md },
    // Under its field and apart from the next one: a field keeps the distance below itself.
    offer: { marginTop: -space.xs, marginBottom: space.lg },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '75%',
        backgroundColor: colors.surface.page,
        borderTopLeftRadius: radii.xxl,
        borderTopRightRadius: radii.xxl,
        paddingTop: space.sm,
        paddingHorizontal: layout.gutter,
        paddingBottom: space.xxl,
    },
    sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    sheetTitle: { ...typeScale.headline, color: colors.text.primary },
    sheetList: { paddingBottom: space.lg },
    close: { minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    pressed: { opacity: colors.interactive.pressedOpacity },
});
