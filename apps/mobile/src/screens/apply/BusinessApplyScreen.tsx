import { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import KeyboardArea from '../../components/ui/KeyboardArea';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Input from '../../components/ui/Input';
import PhoneField from '../../components/ui/PhoneField';
import Screen from '../../components/ui/Screen';
import { SkeletonCard } from '../../components/ui/Skeleton';
import MotionPressable from '../../components/ui/MotionPressable';
import { colors } from '../../constants/colors';
import { useToast } from '../../contexts/ToastContext';
import { selectionHaptic } from '../../lib/haptics';
import { webPageUrl } from '../../lib/webLinks';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { useNavigationSession } from '../../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../../navigation/types';
import { ApplicationAuthGate } from './ApplicationAuthGate';
import { fetchBusinessApplicationDefaults, fetchMyBusinessApplication, submitBusinessApplication } from './applicationApi';
import { BusinessApplicationStatusCard } from './BusinessApplicationStatusCard';
import {
    EMPTY_BUSINESS_APPLICATION,
    PROPOSE_CATEGORY_VALUE,
    businessApplicationError,
    applicationRetryMinutes,
    businessApplicationErrorKey,
    resolveCategory,
    type BusinessApplicationForm,
} from './applicationModel';
import { applyStyles as styles } from './applyStyles';

type Field = keyof BusinessApplicationForm;

/**
 * Instagram and 2GIS take a handle, a link or plain text (the server makes a link of a handle and
 * keeps other text for the reviewer); the map fields take links.
 */
const LINK_FIELDS: { field: Field; label: MobileI18nKey | 'Instagram'; placeholder: MobileI18nKey | string; url: boolean }[] = [
    { field: 'instagram', label: 'Instagram', placeholder: 'parity.apply.links.instagramPlaceholder', url: false },
    { field: 'two_gis', label: 'parity.apply.links.twoGis', placeholder: 'parity.apply.links.twoGisPlaceholder', url: false },
    { field: 'google_maps', label: 'parity.apply.links.googleMaps', placeholder: 'https://maps.google.com/...', url: true },
    { field: 'yandex_maps', label: 'parity.apply.links.yandexMaps', placeholder: 'https://yandex.ru/maps/...', url: true },
];

/** The website's /business/apply: connect a new business to Kezek (an application to the admins). */
export default function BusinessApplyScreen() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { hasSession } = useNavigationSession();
    const { showToast } = useToast();
    const [form, setForm] = useState<BusinessApplicationForm>(EMPTY_BUSINESS_APPLICATION);
    const [categoryChoice, setCategoryChoice] = useState('');
    const [proposedCategory, setProposedCategory] = useState('');
    const [errorKey, setErrorKey] = useState<MobileI18nKey | null>(null);
    const [retryMinutes, setRetryMinutes] = useState(1);
    const [sent, setSent] = useState(false);
    const [reapplying, setReapplying] = useState(false);
    const [openingWorkspace, setOpeningWorkspace] = useState(false);
    const prefilled = useRef(false);
    const scrollRef = useRef<ScrollView>(null);
    const queryClient = useQueryClient();

    const defaultsQuery = useQuery({
        queryKey: ['business-application-defaults'],
        queryFn: fetchBusinessApplicationDefaults,
        enabled: hasSession,
    });
    const statusQuery = useQuery({
        queryKey: ['my-business-application'],
        queryFn: fetchMyBusinessApplication,
        enabled: hasSession,
    });
    const categories = defaultsQuery.data?.categories ?? [];
    const application = statusQuery.data ?? null;
    const showForm = !application || (application.status === 'rejected' && reapplying);

    /** The owner role came with the approval: reload the roles, so the Business tab appears, then open it. */
    const openWorkspace = async () => {
        setOpeningWorkspace(true);
        try {
            await queryClient.invalidateQueries({ queryKey: ['user'] });
            await queryClient.invalidateQueries({ queryKey: ['user-role'] });
            navigation.popTo('Main', { screen: 'Dashboard' });
        } finally {
            setOpeningWorkspace(false);
        }
    };

    useEffect(() => {
        const defaults = defaultsQuery.data;
        if (!defaults || prefilled.current) return;
        prefilled.current = true;
        setForm((current) => ({
            ...current,
            contact_name: current.contact_name || defaults.contact_name,
            phone: current.phone || defaults.phone,
            email: current.email || defaults.email,
        }));
        if (!defaults.categories.length) setCategoryChoice(PROPOSE_CATEGORY_VALUE);
    }, [defaultsQuery.data]);

    const submit = useMutation({
        mutationFn: () => submitBusinessApplication(trimmed(form), resolveCategory(categoryChoice, proposedCategory)),
        onSuccess: () => {
            setSent(true);
            setReapplying(false);
            // The new application is pending now: the screen shows its status instead of the form.
            void statusQuery.refetch();
            setForm({ ...EMPTY_BUSINESS_APPLICATION });
            setProposedCategory('');
            setCategoryChoice(categories.length ? '' : PROPOSE_CATEGORY_VALUE);
            scrollRef.current?.scrollTo({ y: 0, animated: true });
        },
        onError: (error: unknown) => {
            setRetryMinutes(applicationRetryMinutes(error));
            setErrorKey(businessApplicationErrorKey(error));
            scrollRef.current?.scrollTo({ y: 0, animated: true });
        },
    });

    const field = (name: Field) => ({
        value: form[name],
        onChangeText: (value: string) => {
            setForm((current) => ({ ...current, [name]: value }));
            setErrorKey(null);
        },
        editable: !submit.isPending,
    });

    const onSubmit = () => {
        const error = businessApplicationError(form, categoryChoice, proposedCategory);
        if (error) {
            setErrorKey(error);
            scrollRef.current?.scrollTo({ y: 0, animated: true });
            return;
        }
        setErrorKey(null);
        submit.mutate();
    };

    const header = (
        <View style={styles.intro}>
            <Text style={styles.description}>
                {hasSession ? t('parity.apply.page.authenticatedDescription') : t('parity.apply.page.guestDescription')}
            </Text>
            {/* «Для бизнеса» of the website: what Kezek gives, how it looks, the price and a contact. */}
            <Button
                title={t('parity.apply.page.about')}
                variant="ghost"
                size="sm"
                onPress={() => { Linking.openURL(webPageUrl('/business')).catch(() => showToast(t('auth.signIn.legalOpenError'), 'error')); }}
                testID="business-apply-about"
            />
        </View>
    );

    if (!hasSession) {
        return (
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.container} contentContainerStyle={styles.content} testID="business-apply-screen">
                {header}
                <ApplicationAuthGate />
            </ScrollView>
        );
    }

    if (defaultsQuery.isLoading || statusQuery.isLoading) {
        return (
            <Screen>
                <SkeletonCard lines={1} />
                <SkeletonCard lines={5} />
            </Screen>
        );
    }

    if (defaultsQuery.isError || statusQuery.isError) {
        return (
            <Screen>
                <ErrorState
                    title={statusQuery.isError ? t('parity.apply.status.loadError') : t('parity.apply.loadError')}
                    retryLabel={t('parity.apply.status.retry')}
                    onRetry={() => {
                        if (defaultsQuery.isError) void defaultsQuery.refetch();
                        if (statusQuery.isError) void statusQuery.refetch();
                    }}
                />
            </Screen>
        );
    }

    if (application && !showForm) {
        return (
            <ScrollView
                keyboardShouldPersistTaps="handled"
                ref={scrollRef}
                style={styles.container}
                contentContainerStyle={styles.content}
                testID="business-apply-screen"
            >
                {sent ? (
                    <FeedbackBanner
                        variant="success"
                        title={t('parity.apply.success.title')}
                        message={t('parity.apply.success.message')}
                        onClose={() => setSent(false)}
                    />
                ) : null}
                <BusinessApplicationStatusCard
                    application={application}
                    categories={categories}
                    onOpenWorkspace={() => void openWorkspace()}
                    openingWorkspace={openingWorkspace}
                    onReapply={() => {
                        setSent(false);
                        setErrorKey(null);
                        setReapplying(true);
                    }}
                />
            </ScrollView>
        );
    }

    return (
        <KeyboardArea style={styles.container}>
            <ScrollView
                ref={scrollRef}
                style={styles.container}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                automaticallyAdjustKeyboardInsets
                testID="business-apply-screen"
            >
                {header}

                <Card variant="plain" padding="md" style={styles.cardGap}>
                    <Text style={styles.hint}>{t('parity.apply.existing.prefix')}</Text>
                    <Button
                        title={t('parity.apply.existing.link')}
                        onPress={() => navigation.navigate('RoleApplication', { mode: 'owner' })}
                        variant="ghost"
                        size="sm"
                    />
                </Card>

                {sent ? (
                    <FeedbackBanner
                        variant="success"
                        title={t('parity.apply.success.title')}
                        message={t('parity.apply.success.message')}
                        onClose={() => setSent(false)}
                    />
                ) : null}
                {errorKey ? <FeedbackBanner variant="danger" message={t(errorKey).replace('{minutes}', String(retryMinutes))} onClose={() => setErrorKey(null)} /> : null}

                {!sent ? (
                    <Card variant="plain" padding="md" style={styles.cardGap}>
                        <Input label={t('parity.apply.field.contactName')} autoComplete="name" {...field('contact_name')} />
                        <PhoneField
                            label={t('parity.apply.field.phone')}
                            hint={t('parity.apply.field.phoneHint')}
                            {...field('phone')}
                        />
                        <Input
                            label={t('parity.apply.field.emailOptional')}
                            helperText={t('parity.apply.field.emailHint')}
                            keyboardType="email-address"
                            autoCapitalize="none"
                            autoComplete="email"
                            {...field('email')}
                        />
                        <Input label={t('parity.apply.field.businessName')} {...field('business_name')} />

                        <View>
                            <Text style={styles.label}>{t('parity.apply.field.category')}</Text>
                            <Text style={[styles.hint, styles.hintGap]}>{t('parity.apply.category.helper')}</Text>
                            <View style={styles.optionsList} accessibilityRole="radiogroup">
                                {[...categories.map((category) => ({ value: category.slug, label: category.name })),
                                    { value: PROPOSE_CATEGORY_VALUE, label: t('parity.apply.category.propose') }].map((option) => {
                                    const selected = categoryChoice === option.value;
                                    return (
                                        <MotionPressable
                                            key={option.value}
                                            onPress={() => {
                                                selectionHaptic();
                                                setCategoryChoice(option.value);
                                                setErrorKey(null);
                                            }}
                                            animateColors
                                            style={[styles.option, selected ? styles.optionSelected : null]}
                                            accessibilityRole="radio"
                                            accessibilityState={{ selected }}
                                            accessibilityLabel={option.label}
                                            testID={`category-${option.value}`}
                                        >
                                            <Text style={styles.optionText}>{option.label}</Text>
                                            {/* One selection style with the booking flow: the accent check on the right. */}
                                            <Ionicons
                                                name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                                                size={22}
                                                color={selected ? colors.accent.text : colors.text.tertiary}
                                            />
                                        </MotionPressable>
                                    );
                                })}
                            </View>
                        </View>

                        {categoryChoice === PROPOSE_CATEGORY_VALUE ? (
                            <Input
                                label={t('parity.apply.proposedCategory.label')}
                                placeholder={t('parity.apply.proposedCategory.placeholder')}
                                helperText={t('parity.apply.proposedCategory.helper')}
                                maxLength={120}
                                value={proposedCategory}
                                onChangeText={(value) => {
                                    setProposedCategory(value);
                                    setErrorKey(null);
                                }}
                                testID="proposed-category-input"
                            />
                        ) : null}

                        <View>
                            <Text style={styles.label}>{t('parity.apply.field.comment')}</Text>
                            <TextInput
                                style={styles.textArea}
                                multiline
                                maxLength={2000}
                                accessibilityLabel={t('parity.apply.field.comment')}
                                placeholderTextColor={colors.text.tertiary}
                                {...field('comment')}
                            />
                        </View>
                    </Card>
                ) : null}

                {!sent ? (
                    <Card variant="plain" padding="md" style={styles.cardGap}>
                        <Text style={styles.label}>{t('parity.apply.links.title')}</Text>
                        <Text style={styles.hint}>{t('parity.apply.links.description')}</Text>
                        {LINK_FIELDS.map(({ field: name, label, placeholder, url }) => (
                            <Input
                                key={name}
                                label={label === 'Instagram' ? label : t(label)}
                                placeholder={url ? placeholder : t(placeholder as MobileI18nKey)}
                                keyboardType={url ? 'url' : 'default'}
                                autoCapitalize="none"
                                autoCorrect={false}
                                {...field(name)}
                            />
                        ))}
                    </Card>
                ) : null}

                {!sent ? (
                    <>
                        <Text style={styles.muted}>{t('parity.apply.consent')}</Text>
                        <Button
                            title={t('parity.apply.submit')}
                            onPress={onSubmit}
                            loading={submit.isPending}
                            disabled={submit.isPending}
                            fullWidth
                        />
                    </>
                ) : null}
            </ScrollView>
        </KeyboardArea>
    );
}

function trimmed(form: BusinessApplicationForm): BusinessApplicationForm {
    return Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim()])) as BusinessApplicationForm;
}
