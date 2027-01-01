import { useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View, type TextInput } from 'react-native';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { RANKING_CITIES } from '@shared-client/rankings';
import { isEmail } from '@shared-client/validation';
import { DEFAULT_SIMPLE_HOURS, simpleHoursProblem, simpleWeek, type SimpleHours } from '@shared-client/weekHours';

import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import ChipGroup from '../../../components/ui/ChipGroup';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Fold from '../../../components/ui/Fold';
import FormField, { FieldGroup, FieldRow } from '../../../components/ui/FormField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import PhoneField from '../../../components/ui/PhoneField';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import Section from '../../../components/ui/Section';
import { CheckboxRow, SwitchRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { space } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { translatePlural, useLanguage } from '../../../i18n';
import { knowsTheEntrance, readPositionFix } from '../../../lib/positionFix';
import type { RootStackParamList } from '../../../navigation/types';
import {
    applyMapPick,
    applyOwnPlace,
    branchFormFrom,
    buildBranchPayload,
    contactDisplayValue,
    contactHelperKey,
    formatGeocodedAddress,
    mapPickerPointFrom,
    NEW_BRANCH_FORM,
    parseCoordinates,
    type BranchFormState,
    type ContactField,
} from './branchForm';
import { BranchRatingCard } from './BranchRatingCard';
import { useLaunchGuide } from '../overview/launchNav';
import { useBusinessSections } from '../sections/useBusinessSections';
import { catalogApi, catalogKeys, type BranchForEdit, type ContactFields } from './catalogApi';
import { catalogErrorText, hasBookingsMessage } from './catalogErrors';
import { QueryState, ui } from './catalogUi';
import BranchMapPicker from './mapPicker/BranchMapPicker';
import type { MapPick } from './mapPicker/usePlacePicker';
import { SimpleHoursFields } from './SimpleHoursFields';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageBranchEdit'>;

/** The website's /dashboard/branches/new and /dashboard/branches/[id]. */
export default function BranchEditScreen({ navigation, route }: Props) {
    const { bizId, branchId } = route.params;
    const { t } = useLanguage();
    const guide = useLaunchGuide(navigation, route.params);
    const overview = useQuery({
        queryKey: catalogKeys.branches(bizId),
        queryFn: () => catalogApi.branches(bizId),
        enabled: !branchId,
    });
    const detail = useQuery({
        queryKey: catalogKeys.branch(bizId, branchId ?? ''),
        queryFn: () => catalogApi.branch(bizId, branchId!),
        enabled: !!branchId,
    });

    if (!branchId) {
        return (
            <QueryState query={overview} skeleton="form">
                {(data) => {
                    // The website's /dashboard/branches/new: owner or super admin, within the limit.
                    if (!data.canManageBranches) {
                        return (
                            <Screen>
                                <FeedbackBanner
                                    variant="danger"
                                    title={t('catalog.branches.new.noAccess.title')}
                                    message={t('catalog.branches.new.noAccess.description')}
                                />
                            </Screen>
                        );
                    }
                    if (data.branches.length >= data.branchLimit) {
                        return (
                            <Screen>
                                <FeedbackBanner
                                    variant="warning"
                                    title={t('catalog.branches.new.limit.title')}
                                    message={translatePlural(t, 'catalog.branches.new.limit.description', data.branchLimit)}
                                />
                            </Screen>
                        );
                    }
                    return (
                        <BranchEditor
                            bizId={bizId}
                            initial={NEW_BRANCH_FORM}
                            businessContacts={data.businessContacts}
                            onDone={() => {
                                navigation.goBack();
                                void guide();
                            }}
                            // The branch is there: «Назад» from its hours leads to the list, not to a form that was sent.
                            onSetHours={(id, name) => navigation.replace('ManageBranchSchedule', { ...route.params, branchId: id, branchName: name })}
                        />
                    );
                }}
            </QueryState>
        );
    }

    return (
        <QueryState query={detail} skeleton="form">
            {(data) => (
                <BranchEditor
                    key={data.branch.id}
                    bizId={bizId}
                    detail={data}
                    initial={branchFormFrom(data.branch)}
                    businessContacts={data.businessContacts}
                    onDone={() => navigation.goBack()}
                    onOpenSchedule={() => navigation.navigate('ManageBranchSchedule', {
                        ...route.params, branchId, branchName: data.branch.name,
                    })}
                    onOpenPromotions={() => navigation.navigate('ManageBranchPromotions', {
                        ...route.params, branchId, branchName: data.branch.name, bizSlug: data.bizSlug,
                    })}
                />
            )}
        </QueryState>
    );
}

const CONTACT_INPUTS: { field: ContactField; label: 'catalog.branches.form.contacts.phone' | 'catalog.branches.form.contacts.whatsapp' | 'catalog.branches.form.contacts.email' | 'catalog.branches.form.contacts.website'; placeholder?: string; keyboard: 'phone-pad' | 'email-address' | 'url' }[] = [
    { field: 'contact_phone', label: 'catalog.branches.form.contacts.phone', keyboard: 'phone-pad' },
    { field: 'contact_whatsapp', label: 'catalog.branches.form.contacts.whatsapp', keyboard: 'phone-pad' },
    { field: 'contact_email', label: 'catalog.branches.form.contacts.email', keyboard: 'email-address' },
    { field: 'website_url', label: 'catalog.branches.form.contacts.website', placeholder: 'https://example.com', keyboard: 'url' },
];

/** The «Не указан» chip of the ranking city. */
const NO_CITY = 'none';

/** The texts under the fields the last save refused. */
type Problems = { name?: string; address?: string; coords?: string; contact_email?: string; website_url?: string; hours?: 'time' | 'days' | null };

/** A branch. A new one is asked what a client needs: the name, the address and the hours; the rest is folded, and it is open to clients at once. */
function BranchEditor({ bizId, detail, initial, businessContacts, onDone, onSetHours, onOpenSchedule, onOpenPromotions }: {
    bizId: string;
    detail?: BranchForEdit;
    initial: BranchFormState;
    businessContacts: ContactFields;
    onDone: () => void;
    /** A new branch whose hours were not saved with it. */
    onSetHours?: (branchId: string, name: string) => void;
    onOpenSchedule?: () => void;
    onOpenPromotions?: () => void;
}) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const promotionsShown = useBusinessSections({ bizId }).visible('promotions');
    const [form, setForm] = useState<BranchFormState>(initial);
    const nameInput = useRef<TextInput>(null);
    const addressInput = useRef<TextInput>(null);
    const [hours, setHours] = useState<SimpleHours>(DEFAULT_SIMPLE_HOURS);
    const [problems, setProblems] = useState<Problems>({});
    /** «Адреса нет»: offered when a new branch is saved without an address. */
    const [noAddress, setNoAddress] = useState<boolean | null>(null);
    const [withoutHours, setWithoutHours] = useState<string | null>(null);
    const [locationError, setLocationError] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [locating, setLocating] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [mapOpen, setMapOpen] = useState(false);
    /** The address that the map or the phone wrote last: only this one may be replaced without a word. */
    const [suggested, setSuggested] = useState<string | null>(null);
    /** Grows with every entrance put by hand: a phone that answers after it does not move it. */
    const marks = useRef(0);
    const byOwnHand = () => {
        marks.current += 1;
        setLocating(false);
    };
    const branchId = detail?.branch.id;
    const creating = !branchId;
    const settled = (...fields: (keyof Problems)[]) => setProblems((current) => {
        const next = { ...current };
        for (const field of fields) delete next[field];
        return next;
    });
    const update = (patch: Partial<BranchFormState>) => {
        const byHand = 'lat' in patch || 'lon' in patch;
        if (byHand) byOwnHand();
        setForm((current) => ({ ...current, ...patch }));
        setFormError(null);
        settled(...(Object.keys(patch) as (keyof Problems)[]), ...(byHand ? ['coords' as const] : []));
    };

    const applyPick = (pick: MapPick) => {
        setSuggested(pick.suggested);
        // «Адреса нет»: what only the map calls the place is no address of the branch; what a person has typed there is one.
        const typed = pick.address !== '' && pick.address !== pick.suggested;
        if (noAddress && typed) setNoAddress(false);
        setForm((current) => applyMapPick(current, noAddress && !typed ? { ...pick, address: '' } : pick));
        setFormError(null);
        setLocationError(null);
        settled('coords', ...(pick.address ? ['address' as const] : []));
        setMapOpen(false);
    };

    const locate = async () => {
        const before = marks.current;
        setLocating(true);
        setLocationError(null);
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (before !== marks.current) return;
            if (permission.status !== 'granted') {
                setLocationError(t('catalog.app.locationDenied'));
                return;
            }
            const position = await readPositionFix(Location.Accuracy.High);
            if (before !== marks.current) return;
            if (!position || !knowsTheEntrance(position)) {
                setLocationError(t(position ? 'catalog.app.locationRough' : 'catalog.app.locationFailed'));
                return;
            }
            const { latitude, longitude } = position;
            const places = noAddress ? [] : await Location.reverseGeocodeAsync({ latitude, longitude }).catch(() => []);
            if (before !== marks.current) return;
            const address = formatGeocodedAddress(places[0]);
            if (address) setSuggested(address);
            setForm((current) => applyOwnPlace(current, { lat: latitude, lon: longitude, address }, suggested));
            setFormError(null);
            settled('coords', ...(address ? ['address' as const] : []));
        } catch {
            if (before === marks.current) setLocationError(t('catalog.app.locationFailed'));
        } finally {
            if (before === marks.current) setLocating(false);
        }
    };

    const coords = parseCoordinates(form.lat, form.lon);
    const openMap = () => {
        if (coords?.lat == null || coords.lon == null) return;
        void Linking.openURL(`https://yandex.ru/maps/?pt=${coords.lon},${coords.lat}&z=17&l=map`);
    };

    const phoneUnfinished = (['contact_phone', 'contact_whatsapp'] as const)
        .some((field) => form[field] !== initial[field] && isPhoneIncomplete(form[field]));

    const save = async () => {
        setFormError(null);
        if (phoneUnfinished) {
            setFormError(t('ui.phone.invalid'));
            return;
        }
        const payload = buildBranchPayload(form, initial);
        const changed = (field: 'contact_email' | 'website_url') => (form[field] !== initial[field] ? form[field].trim() : '');
        const found: Problems = {
            name: form.name.trim() ? undefined : t('catalog.branches.form.nameRequired'),
            address: creating && !noAddress && !form.address.trim() ? t('catalog.branches.form.addressRequired') : undefined,
            coords: payload ? undefined : t('catalog.app.coordsInvalid'),
            contact_email: changed('contact_email') && !isEmail(changed('contact_email')) ? t('catalog.branches.form.contacts.emailInvalid') : undefined,
            website_url: changed('website_url') && !/^https?:\/\/\S+$/i.test(changed('website_url')) ? t('catalog.branches.form.contacts.websiteInvalid') : undefined,
            hours: creating ? simpleHoursProblem(hours) : null,
        };
        setProblems(found);
        if (found.address) setNoAddress((shown) => shown ?? false);
        if (!payload || Object.values(found).some(Boolean)) {
            setFormError(t('catalog.services.form.error.fixFields'));
            (found.name ? nameInput : found.address ? addressInput : null)?.current?.focus();
            return;
        }
        setSaving(true);
        try {
            const made = branchId
                ? (await catalogApi.updateBranch(bizId, branchId, payload), null)
                : await catalogApi.createBranch(bizId, { ...payload, schedule: simpleWeek(hours) });
            await queryClient.invalidateQueries({ queryKey: catalogKeys.all(bizId) });
            if (made?.schedule_saved === false && made.id) {
                setWithoutHours(made.id);
                return;
            }
            showToast(t('catalog.app.saved'), 'success');
            onDone();
        } catch (error) {
            setFormError(catalogErrorText(error, t('catalog.app.saveError'), t));
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        if (!branchId) return;
        const accepted = await confirm({
            title: t('catalog.branches.delete.confirmTitle'),
            message: t('catalog.branches.delete.confirm'),
            confirmLabel: t('catalog.branches.delete.button'),
            cancelLabel: t('catalog.common.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;
        setDeleting(true);
        try {
            await catalogApi.deleteBranch(bizId, branchId);
            await queryClient.invalidateQueries({ queryKey: catalogKeys.all(bizId) });
            showToast(t('catalog.branches.delete.success'), 'success');
            onDone();
        } catch (error) {
            showToast(hasBookingsMessage(error, 'branch', t) ?? catalogErrorText(error, t('catalog.app.saveError'), t), 'error');
        } finally {
            setDeleting(false);
        }
    };

    const hasCoords = coords?.lat != null && coords.lon != null;
    const contactsProblem = Boolean(phoneUnfinished || problems.contact_email || problems.website_url);
    const fromBusiness = form.inherit_business_contacts && CONTACT_INPUTS.some(({ field }) => businessContacts[field]);

    if (withoutHours) {
        return (
            <Screen testID="branch-without-hours">
                <FeedbackBanner variant="warning" message={t('catalog.branches.form.hoursNotSaved')} />
                <Button title={t('catalog.scheduling.setHours')} onPress={() => onSetHours?.(withoutHours, form.name.trim())} fullWidth testID="branch-set-hours" />
            </Screen>
        );
    }

    return (
        <Screen
            keyboard
            testID="manage-branch-edit-screen"
            footer={(
                <ActionBar
                    primary={{
                        title: saving ? t('catalog.branches.form.saving') : t('catalog.branches.form.save'),
                        onPress: () => void save(),
                        loading: saving,
                        testID: 'branch-save',
                    }}
                >
                    {formError ? <FeedbackBanner variant="danger" message={formError} compact /> : null}
                </ActionBar>
            )}
        >
            {/* The header names the screen ("Новый филиал" / the branch): no second title here. */}
            {detail?.bizName ? <ScreenIntro>{detail.bizName}</ScreenIntro> : null}

            <FieldGroup>
                <FormField
                    ref={nameInput}
                    label={t('catalog.branches.form.name')}
                    required
                    value={form.name}
                    onChangeText={(name) => update({ name })}
                    placeholder={t('catalog.branches.form.namePlaceholder')}
                    error={problems.name}
                    testID="branch-name"
                />
                <FormField
                    ref={addressInput}
                    label={t('catalog.branches.form.address')}
                    value={form.address}
                    onChangeText={(address) => update({ address })}
                    placeholder={t('catalog.branches.form.addressPlaceholder')}
                    hint={t('catalog.branches.form.addressManualHint')}
                    error={problems.address}
                    multiline
                    testID="branch-address"
                />
                {noAddress !== null ? (
                    <View style={styles.noAddress}>
                        <CheckboxRow
                            label={t('catalog.branches.form.noAddress')}
                            checked={noAddress}
                            onChange={(on) => { setNoAddress(on); settled('address'); }}
                            testID="branch-no-address"
                        />
                    </View>
                ) : null}
                <Button
                    title={t('catalog.app.pickOnMap')}
                    onPress={() => { byOwnHand(); setMapOpen(true); }}
                    variant="outline"
                    leadingIcon={<Ionicons name="map-outline" size={18} color={colors.text.primary} />}
                    fullWidth
                    style={styles.pickOnMap}
                    testID="branch-pick-on-map"
                />
                <Button
                    title={locating ? t('catalog.app.locating') : t('catalog.app.useLocation')}
                    onPress={() => void locate()}
                    loading={locating}
                    variant="outline"
                    leadingIcon={<Ionicons name="locate-outline" size={18} color={colors.text.primary} />}
                    fullWidth
                    style={styles.locate}
                />
                {creating ? (hasCoords ? <Text style={[ui.muted, styles.mapMarked]} testID="branch-map-marked">{t('catalog.branches.form.mapMarked')}</Text> : null) : (
                    <FieldRow>
                        <FormField
                            label={t('catalog.app.latitude')}
                            value={form.lat}
                            onChangeText={(lat) => update({ lat })}
                            keyboardType="numbers-and-punctuation"
                            placeholder="40.528300"
                            testID="branch-lat"
                        />
                        <FormField
                            label={t('catalog.app.longitude')}
                            value={form.lon}
                            onChangeText={(lon) => update({ lon })}
                            keyboardType="numbers-and-punctuation"
                            placeholder="72.798500"
                            testID="branch-lon"
                        />
                    </FieldRow>
                )}
                {locationError ?? problems.coords ? <Text style={[ui.error, styles.coordsError]} accessibilityRole="alert">{locationError ?? problems.coords}</Text> : null}
                {hasCoords ? (
                    <View style={styles.coordsActions}>
                        <Button
                            title={t('catalog.app.openMap')}
                            onPress={openMap}
                            variant="ghost"
                            size="sm"
                            leadingIcon={<Ionicons name="map-outline" size={16} color={colors.text.primary} />}
                        />
                        <Button
                            title={t('catalog.app.clearCoords')}
                            onPress={() => update({ lat: '', lon: '' })}
                            variant="ghost"
                            size="sm"
                            textStyle={styles.mutedAction}
                        />
                    </View>
                ) : null}
                <BranchMapPicker
                    visible={mapOpen}
                    opensWith={{ point: mapPickerPointFrom(form), address: form.address, suggested }}
                    onClose={() => setMapOpen(false)}
                    onConfirm={applyPick}
                />
            </FieldGroup>

            {creating ? (
                <Section title={t('catalog.branches.form.hours')} testID="branch-hours">
                    <SimpleHoursFields value={hours} onChange={(value) => { setHours(value); settled('hours'); }} problem={problems.hours} disabled={saving} testID="branch-hours" />
                    <Text style={ui.muted}>{t('catalog.branches.form.hoursHint')}</Text>
                </Section>
            ) : null}

            {/* Folded while the branch shows the contacts of the business, as almost every branch does. */}
            <Fold
                title={t('catalog.branches.form.contacts.title')}
                hint={t(fromBusiness ? 'catalog.branches.form.contacts.fromBusiness' : 'catalog.branches.form.contacts.description')}
                startsOpen={!initial.inherit_business_contacts || CONTACT_INPUTS.some(({ field }) => Boolean(initial[field]))}
                keepOpen={contactsProblem}
                testID="branch-contacts"
            >
                <Card variant="plain" padding="md" style={ui.group}>
                    <SwitchRow
                        label={t('catalog.branches.form.contacts.inherit')}
                        hint={t('catalog.branches.form.contacts.inheritHint')}
                        value={form.inherit_business_contacts}
                        onChange={(inherit_business_contacts) => update({ inherit_business_contacts })}
                        testID="branch-inherit"
                    />
                </Card>
                <FieldGroup>
                    {CONTACT_INPUTS.map(({ field, label, placeholder, keyboard }) => {
                        const helper = contactHelperKey(form, field, businessContacts);
                        if (keyboard === 'phone-pad') {
                            return (
                                <PhoneField
                                    key={field}
                                    label={t(label)}
                                    value={contactDisplayValue(form, field, businessContacts)}
                                    onChangeText={(value) => update({ [field]: value } as Partial<BranchFormState>)}
                                    hint={helper ? t(helper) : undefined}
                                    foreignHint={field === 'contact_phone'}
                                    autoComplete="off"
                                    testID={`branch-${field}`}
                                />
                            );
                        }
                        return (
                            <FormField
                                key={field}
                                label={t(label)}
                                value={contactDisplayValue(form, field, businessContacts)}
                                onChangeText={(value) => update({ [field]: value } as Partial<BranchFormState>)}
                                placeholder={placeholder}
                                hint={helper ? t(helper) : undefined}
                                error={field === 'contact_email' || field === 'website_url' ? problems[field] : undefined}
                                keyboardType={keyboard}
                                autoCapitalize="none"
                                autoCorrect={false}
                                testID={`branch-${field}`}
                            />
                        );
                    })}
                </FieldGroup>
            </Fold>

            {form.city !== undefined ? (
                <Section title={t('ratings.branch.city')} caption={t('ratings.branch.cityHint')} testID="branch-city">
                    <ChipGroup
                        options={[
                            { key: NO_CITY, label: t('ratings.branch.cityNone') },
                            ...RANKING_CITIES.map((key) => ({ key, label: t(`ratings.city.${key}`) })),
                        ]}
                        value={form.city ?? NO_CITY}
                        onChange={(value) => update({ city: value === NO_CITY ? null : value })}
                        layout="wrap"
                        accessibilityLabel={t('ratings.branch.city')}
                        testID="branch-city-chips"
                    />
                </Section>
            ) : null}

            {creating ? null : (
                <Card variant="plain" padding="md" style={ui.group}>
                    <SwitchRow
                        label={t('catalog.branches.form.active')}
                        value={form.is_active}
                        onChange={(is_active) => update({ is_active })}
                        testID="branch-active"
                    />
                </Card>
            )}

            {detail ? (
                <>
                    <Section title={t('catalog.app.group.more')}>
                        <ListGroup inset>
                            <ListRow
                                icon="time-outline"
                                title={t('catalog.branches.schedule.title')}
                                onPress={() => onOpenSchedule?.()}
                                accessibilityHint={t('catalog.app.openSchedule')}
                                testID="branch-open-schedule"
                            />
                            {promotionsShown ? (
                                <ListRow
                                    icon="gift-outline"
                                    iconTone="warning"
                                    title={t('catalog.branches.promotions.title')}
                                    onPress={() => onOpenPromotions?.()}
                                    accessibilityHint={t('catalog.app.openPromotions')}
                                    testID="branch-open-promotions"
                                />
                            ) : null}
                        </ListGroup>
                    </Section>
                    {detail.ratingWeights && detail.workIndexOpen === true ? (
                        <BranchRatingCard score={detail.branch.rating_score} weights={detail.ratingWeights} />
                    ) : null}
                    {/* Danger zone: super admin only, as on the website; set apart at the very end. */}
                    {detail.isSuperAdmin ? (
                        <Section title={t('catalog.branches.danger.title')} caption={t('catalog.branches.danger.desc')}>
                            <ListGroup>
                                <ListRow
                                    icon="trash-outline"
                                    destructive
                                    title={deleting ? t('catalog.branches.delete.deleting') : t('catalog.branches.delete.button')}
                                    onPress={() => void remove()}
                                    disabled={deleting}
                                    chevron={false}
                                    testID="branch-delete"
                                />
                            </ListGroup>
                        </Section>
                    ) : null}
                </>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    pickOnMap: { marginBottom: space.sm },
    locate: { marginBottom: space.lg },
    coordsError: { marginTop: -space.sm, marginBottom: space.md },
    coordsActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: -space.sm, marginBottom: space.sm },
    mutedAction: { color: colors.text.secondary },
    mapMarked: { marginTop: -space.sm, marginBottom: space.lg },
    noAddress: { marginTop: -space.md, marginBottom: space.sm },
});
