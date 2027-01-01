import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    QUEUE_MODES, financeOffBlocked, sectionSwitchedOn, type FeatureSwitch, type FeatureSwitchState, type QueueMode, type SectionsSettings, type SwitchableSection,
} from '@shared-client/sections';

import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { RadioRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLanguage, type Translate } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import type { RootStackParamList } from '../../../navigation/types';
import { catalogErrorText } from '../catalog/catalogErrors';
import { formatMoney } from '../opsKit/money';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import FinanceOffBlocked from './FinanceOffBlocked';
import { fetchSectionsSettings, saveFeature, saveSection, sectionsKeys } from './sectionsApi';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageSections'>;
type OnOffFeature = Extract<FeatureSwitchState, { on: boolean }>;

/** What switching the section off does, the website's SectionOffDetails. Numbers that were not read are left out. */
function offLines(section: SwitchableSection, { supplies_pending: pending, obligations, finance }: SectionsSettings, t: Translate): string[] {
    const lines = [t(`sections.off.${section}`)];
    if (section === 'supplies' && pending) lines.push(t('sections.off.suppliesPending', { count: pending }));
    if (section === 'visit_packages') {
        lines.push(t('sections.off.packagesKept'));
        if (obligations?.packages) lines.push(t('sections.off.packagesLeft', { clients: obligations.package_clients, visits: obligations.package_visits }));
    }
    if (section === 'gift_certificates') {
        lines.push(t('sections.off.certificatesKept'));
        if (obligations?.certificates) lines.push(t('sections.off.certificatesLeft', { count: obligations.certificates, amount: formatMoney(obligations.certificates_left, t) }));
    }
    if (section === 'promotions' && obligations?.promotions) {
        const bookings = obligations.promotion_bookings ? ` ${t('sections.off.promotionBookings', { count: obligations.promotion_bookings })}` : '';
        lines.push(t('sections.off.promotionsActive', { promotions: obligations.promotions }) + bookings);
    }
    if (section === 'finance') {
        lines.push(t('sections.off.financeLost'), t('sections.off.financeMasters'), t('sections.off.financePackages'), t('sections.off.financeCertificates'));
        if (finance?.unfinished_visits) lines.push(t('sections.off.financeUnfinished', { count: finance.unfinished_visits }));
        if (finance?.advances.length) lines.push(t('sections.off.financeAdvances', { list: finance.advances.map((row) => `${row.name}: ${formatMoney(row.amount, t)}`).join(', ') }));
        lines.push(t('sections.off.financeOffline'));
    }
    return [...lines, t('sections.off.price')];
}

/**
 * «Настройки → Разделы», the website's /dashboard/settings/sections (docs/BUSINESS_SECTIONS.md): the owner hides menu
 * sections the business does not use, and finds the switches of the automatic features in one place. Every change is saved
 * at once; switching a section off asks first.
 */
export default function ManageSectionsScreen({ navigation, route }: Props) {
    const { bizId, bizName, tz } = route.params;
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const [saving, setSaving] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const query = useQuery({ queryKey: sectionsKeys.settings(bizId), queryFn: () => fetchSectionsSettings(bizId), retry: false });

    if (query.isLoading) return <ScreenSkeleton testID="manage-sections-loading" />;
    if (getApiErrorStatus(query.error) === 403) {
        return (
            <Screen>
                <EmptyState icon="lock-closed-outline" title={t('catalog.business.contactSettings.noAccessTitle')} message={t('catalog.business.contactSettings.noAccessDescription')} />
            </Screen>
        );
    }
    if (!query.data) return <LoadError screen title={t('sections.loadError')} onRetry={() => void query.refetch()} />;

    const settings = query.data;
    const { sections, features } = settings;

    const change = async (action: () => Promise<unknown>) => {
        setSaving(true);
        setMessage(null);
        try {
            await action();
            setMessage({ variant: 'success', text: t('sections.saved') });
        } catch (error) {
            setMessage({ variant: 'danger', text: catalogErrorText(error, t('sections.saveError'), t) });
        } finally {
            // Read back in both cases: menus, this screen and the features' own settings show what is stored.
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['business-sections'] }),
                queryClient.invalidateQueries({ queryKey: ['manage', bizId] }),
            ]);
            setSaving(false);
        }
    };

    const switchFeature = (key: FeatureSwitch, value: boolean | QueueMode) => void change(() => saveFeature(bizId, key, value));

    const switchSection = async (section: SwitchableSection, on: boolean) => {
        if (on) return change(() => saveSection(bizId, section, true));
        // Read again before the question: a shift may have been opened or closed since the screen was drawn.
        const current = section === 'finance' ? (await query.refetch()).data ?? settings : settings;
        if (section === 'finance' && financeOffBlocked(current.finance)) {
            setBlocked(true);
            return;
        }
        const accepted = await confirm({
            title: t('sections.off.title', { name: t(`sections.${section}`) }),
            message: offLines(section, current, t).join('\n\n'),
            confirmLabel: t('sections.turnOff'),
            cancelLabel: t('catalog.common.cancel'),
        });
        if (!accepted) return;
        const digests = section === 'reports'
            ? features.filter((feature) => (feature.key === 'digest_email' || feature.key === 'digest_push') && 'on' in feature && feature.on)
            : [];
        const stopDigest = digests.length > 0 && await confirm({
            title: t('sections.digest.title'),
            message: t('sections.digest.message'),
            confirmLabel: t('sections.digest.stop'),
            cancelLabel: t('sections.digest.keep'),
        });
        return change(async () => {
            await saveSection(bizId, section, false);
            for (const digest of stopDigest ? digests : []) await saveFeature(bizId, digest.key, false);
        });
    };

    const openPlans = () => navigation.navigate('ManageBilling', { bizId, bizName, tz: tz ?? null });
    const queue = features.find((feature) => feature.key === 'walk_in_queue');
    const switches = features.filter((feature): feature is OnOffFeature => feature.key !== 'walk_in_queue');
    const hint = (feature: OnOffFeature) => [t(`sections.${feature.key}Hint`), feature.block ? t(`sections.block.${feature.block}`) : null].filter(Boolean).join(' ');

    return (
        <Screen testID="manage-sections-screen">
            <FinanceOffBlocked
                finance={settings.finance}
                visible={blocked && financeOffBlocked(settings.finance)}
                onClose={() => setBlocked(false)}
                onPay={(debt) => {
                    setBlocked(false);
                    navigation.navigate('ManageStaffFinanceStats', { bizId, bizName, tz: tz ?? null, staffId: debt.staff_id, staffName: debt.name, payout: debt.amount });
                }}
                onPackages={() => {
                    setBlocked(false);
                    navigation.navigate('ManageVisitPackages', { bizId, bizName, tz: tz ?? null, tab: 'sold' });
                }}
                onCertificates={() => {
                    setBlocked(false);
                    navigation.navigate('ManageGiftCertificates', { bizId, bizName, tz: tz ?? null });
                }}
            />
            <Text style={styles.text}>{t('sections.description')}</Text>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Section title={t('sections.groupMenu')} caption={t('sections.groupMenuHint')}>
                <ListGroup>
                    {sections.map(({ key, state }) => (
                        <ListRow
                            key={key}
                            title={t(`sections.${key}`)}
                            subtitle={state === 'locked' ? t('sections.block.not_in_plan') : state === 'closing' ? t('sections.closing.note') : t(`sections.${key}Hint`)}
                            subtitleNumberOfLines={4}
                            switchValue={sectionSwitchedOn(state)}
                            onSwitchChange={(on) => void switchSection(key, on)}
                            disabled={saving}
                            testID={`section-switch-${key}`}
                        />
                    ))}
                </ListGroup>
            </Section>
            <Section title={t('sections.groupFeatures')} caption={t('sections.groupFeaturesHint')}>
                <ListGroup>
                    {switches.map((feature) => (
                        <ListRow
                            key={feature.key}
                            title={t(`sections.${feature.key}`)}
                            subtitle={hint(feature)}
                            numberOfLines={2}
                            subtitleNumberOfLines={4}
                            switchValue={feature.on}
                            onSwitchChange={(on) => switchFeature(feature.key, on)}
                            disabled={saving || (!feature.on && feature.block !== undefined)}
                            testID={`section-switch-${feature.key}`}
                        />
                    ))}
                </ListGroup>
                {switches.some((feature) => feature.block === 'not_in_plan') ? (
                    <Button title={t('sections.billing')} onPress={openPlans} variant="outline" testID="sections-open-billing" />
                ) : null}
            </Section>
            {queue?.key === 'walk_in_queue' ? (
                <Section title={t('sections.walk_in_queue')} caption={t('sections.walk_in_queueHint')}>
                    <ListGroup>
                        {QUEUE_MODES.map((mode) => (
                            <RadioRow
                                key={mode}
                                label={t(`sections.queue.${mode}`)}
                                selected={queue.mode === mode}
                                onSelect={() => { if (queue.mode !== mode) switchFeature('walk_in_queue', mode); }}
                                disabled={saving}
                                testID={`section-queue-${mode}`}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    text: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary },
});
