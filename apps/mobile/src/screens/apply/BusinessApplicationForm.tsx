import { useRef, useState } from 'react';
import { Text, View, type TextInput } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation } from '@tanstack/react-query';
import { categoryName } from '@shared-client/categoryNames';

import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Fold from '../../components/ui/Fold';
import Input from '../../components/ui/Input';
import PhoneField from '../../components/ui/PhoneField';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { submitBusinessApplication, type BusinessApplicationDefaults } from './applicationApi';
import {
    EMPTY_BUSINESS_APPLICATION,
    PROPOSE_CATEGORY_VALUE,
    applicationRetryMinutes,
    businessApplicationErrorKey,
    businessApplicationProblems,
    resolveCategory,
    type BusinessApplicationForm as Fields,
    type BusinessApplicationProblems,
    type MyBusinessApplication,
} from './applicationModel';
import { applyStyles as styles } from './applyStyles';

/**
 * Instagram and 2GIS take a handle, a link or plain text (the server makes a link of a handle and
 * keeps other text for the reviewer); the map fields take links.
 */
const LINK_FIELDS: { field: keyof Fields; label: MobileI18nKey | 'Instagram'; placeholder: MobileI18nKey | string; url: boolean }[] = [
    { field: 'instagram', label: 'Instagram', placeholder: 'parity.apply.links.instagramPlaceholder', url: false },
    { field: 'two_gis', label: 'parity.apply.links.twoGis', placeholder: 'parity.apply.links.twoGisPlaceholder', url: false },
    { field: 'google_maps', label: 'parity.apply.links.googleMaps', placeholder: 'https://maps.google.com/...', url: true },
    { field: 'yandex_maps', label: 'parity.apply.links.yandexMaps', placeholder: 'https://yandex.ru/maps/...', url: true },
];

type Props = {
    defaults: BusinessApplicationDefaults;
    /** The declined application the new one starts from. */
    previous: MyBusinessApplication | null;
    onSent: (sent: { id: string | null; business_name: string; category: string }) => void;
    /** What is missing is at the top of the form and has no keyboard to bring it into view. */
    onFixAbove: () => void;
};

/** POST /api/business-applications. Four things are asked; the comment and the links are folded and may stay empty. */
export function BusinessApplicationForm({ defaults, previous, onSent, onFixAbove }: Props) {
    const { t, locale } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const [form, setForm] = useState<Fields>(() => ({
        ...EMPTY_BUSINESS_APPLICATION,
        contact_name: defaults.contact_name,
        phone: defaults.phone,
        business_name: previous?.business_name ?? '',
    }));
    // What the earlier application named: a slug of the list or the person's own words.
    const named = previous?.category?.trim() ?? '';
    const listed = defaults.categories.some(({ slug }) => slug === named);
    const [categoryChoice, setCategoryChoice] = useState(listed ? named : named || !defaults.categories.length ? PROPOSE_CATEGORY_VALUE : '');
    const [proposedCategory, setProposedCategory] = useState(listed ? '' : named);
    const [problems, setProblems] = useState<BusinessApplicationProblems>({});
    const proposing = categoryChoice === PROPOSE_CATEGORY_VALUE;

    const businessInput = useRef<TextInput>(null);
    const proposedInput = useRef<TextInput>(null);
    const personInput = useRef<TextInput>(null);
    const phoneInput = useRef<TextInput>(null);

    const submit = useMutation({
        mutationFn: async () => {
            const category = resolveCategory(categoryChoice, proposedCategory);
            const sent = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim()])) as Fields;
            return { id: await submitBusinessApplication(sent, category), business_name: sent.business_name, category };
        },
        onSuccess: onSent,
    });
    const errorKey = submit.error ? businessApplicationErrorKey(submit.error) : null;

    const settled = (name: keyof BusinessApplicationProblems) => setProblems((current) => ({ ...current, [name]: undefined }));
    const field = (name: keyof Fields) => ({
        value: form[name],
        onChangeText: (value: string) => {
            setForm((current) => ({ ...current, [name]: value }));
            if (name === 'business_name' || name === 'contact_name' || name === 'phone') settled(name);
        },
        editable: !submit.isPending,
    });
    const problem = (name: keyof BusinessApplicationProblems) => (problems[name] ? t(problems[name]) : undefined);

    const onSubmit = () => {
        submit.reset();
        const found = businessApplicationProblems(form, categoryChoice, proposedCategory);
        setProblems(found);
        if (found.business_name) businessInput.current?.focus();
        else if (found.category && proposing) proposedInput.current?.focus();
        else if (found.category) onFixAbove();
        else if (found.contact_name) personInput.current?.focus();
        else if (found.phone) phoneInput.current?.focus();
        else submit.mutate();
    };

    return (
        <View style={styles.formGap}>
            <Input
                ref={businessInput}
                label={t('parity.apply.field.businessName')}
                required
                maxLength={180}
                error={problem('business_name')}
                testID="apply-business-name"
                {...field('business_name')}
            />
            <View>
                <Text style={styles.label}>{t('parity.apply.field.category')}</Text>
                <ChipGroup
                    layout="wrap"
                    options={[
                        ...defaults.categories.map(({ slug, name }) => ({ key: slug, label: categoryName(slug, name, locale) })),
                        { key: PROPOSE_CATEGORY_VALUE, label: t('parity.apply.category.propose') },
                    ]}
                    value={categoryChoice || null}
                    onChange={(choice) => {
                        setCategoryChoice(choice);
                        settled('category');
                    }}
                    disabled={submit.isPending}
                    accessibilityLabel={t('parity.apply.field.category')}
                    testID="category"
                />
                {problems.category && !proposing ? <Text style={styles.problem} accessibilityLiveRegion="polite">{t(problems.category)}</Text> : null}
            </View>
            {proposing ? (
                <Input
                    ref={proposedInput}
                    label={t('parity.apply.proposedCategory.label')}
                    required
                    placeholder={t('parity.apply.proposedCategory.placeholder')}
                    maxLength={120}
                    value={proposedCategory}
                    onChangeText={(value) => {
                        setProposedCategory(value);
                        settled('category');
                    }}
                    editable={!submit.isPending}
                    error={problem('category')}
                    testID="proposed-category-input"
                />
            ) : null}
            <Input
                ref={personInput}
                label={t('parity.apply.field.contactName')}
                required
                maxLength={120}
                autoComplete="name"
                error={problem('contact_name')}
                testID="apply-contact-name"
                {...field('contact_name')}
            />
            <PhoneField
                ref={phoneInput}
                label={t('parity.apply.field.phone')}
                required
                hint={t('parity.apply.field.phoneHint')}
                error={problem('phone')}
                testID="apply-phone"
                {...field('phone')}
            />
            <Fold title={t('parity.apply.more.title')} hint={t('parity.apply.more.hint')} testID="apply-more">
                <Input label={t('parity.apply.field.comment')} multiline numberOfLines={4} maxLength={2000} {...field('comment')} />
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
            </Fold>

            {errorKey ? (
                <FeedbackBanner
                    variant="danger"
                    message={t(errorKey).replace('{minutes}', String(applicationRetryMinutes(submit.error)))}
                    action={errorKey === 'parity.apply.error.businessExists' ? (
                        <Button title={t('parity.apply.existing.link')} onPress={() => navigation.navigate('RoleApplication', { mode: 'owner' })} variant="outline" size="sm" />
                    ) : undefined}
                    onClose={submit.reset}
                />
            ) : null}
            <Button title={t('parity.apply.submit')} onPress={onSubmit} loading={submit.isPending} disabled={submit.isPending} fullWidth testID="apply-submit" />
            <Text style={styles.muted}>{t('parity.apply.consent')}</Text>
        </View>
    );
}
