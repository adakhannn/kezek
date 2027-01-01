import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { spellCertificateCode, type GiftCertificate } from '@shared-client/giftCertificates';

import SegmentedTabs from '../../../components/SegmentedTabs';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import Section from '../../../components/ui/Section';
import { SkeletonList } from '../../../components/ui/Skeleton';
import StatTile from '../../../components/ui/StatTile';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { formatYmd } from '../../../utils/format';
import { usePlanFeatureGate } from '../billing/planErrors';
import { useCurrentBusinessReady } from '../opsKit/format';
import { formatMoney } from '../opsKit/money';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import { useTurnOnSection } from '../sections/SectionGate';
import { useBusinessSections } from '../sections/useBusinessSections';
import CertificateSheet from './CertificateSheet';
import SellCertificateSheet from './SellCertificateSheet';
import { CERTIFICATE_TONE, certificateKeys, fetchCertificates, invalidateCertificates } from './certificatesData';

/** «Подарочные сертификаты», the website's /dashboard/gift-certificates: what is owed, the certificates, the sale. */
export default function ManageGiftCertificatesScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageGiftCertificates'>>();
    const { bizId, bizName, tz } = params;
    const { t, locale } = useLanguage();
    const queryClient = useQueryClient();
    const business = useCurrentBusinessReady(bizId);
    // Selling needs the «Команда» plan: say so before the form, not after it.
    const planGate = usePlanFeatureGate({ bizId, bizName, tz: tz ?? null });
    // Switched off while sold ones have money left: no sale, the rest works.
    const sections = useBusinessSections({ bizId });
    const turnOn = useTurnOnSection('gift_certificates');
    const [tab, setTab] = useState<'active' | 'finished'>('active');
    const [typed, setTyped] = useState('');
    const [search, setSearch] = useState('');
    const [selling, setSelling] = useState(false);
    const [opened, setOpened] = useState<{ id: string; fresh: boolean } | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => setSearch(typed.trim()), 300);
        return () => clearTimeout(timer);
    }, [typed]);

    const query = useInfiniteQuery({
        queryKey: certificateKeys.list(bizId, tab === 'finished', search),
        queryFn: ({ pageParam }) => fetchCertificates(tab === 'finished', search, pageParam),
        initialPageParam: null as GiftCertificate | null,
        getNextPageParam: (last) => (last.hasMore ? last.items.at(-1) ?? null : null),
        enabled: business.ready,
        placeholderData: keepPreviousData,
    });

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready) return <ScreenSkeleton />;

    const first = query.data?.pages[0];
    const items = query.data?.pages.flatMap((page) => page.items) ?? [];
    const closing = sections.isClosing('gift_certificates');
    const money = (value: number) => formatMoney(value, t);
    const refresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="manage-certificates-screen">
            {closing ? (
                <Section gap={space.md}>
                    {turnOn.error ? <FeedbackBanner variant="danger" message={turnOn.error} compact /> : null}
                    <FeedbackBanner variant="info" title={t('certificates.closing.title')} message={t('certificates.closing.text')} />
                    {sections.canEdit ? <Button title={t('sections.turnOn')} onPress={() => void turnOn.turnOn(bizId)} loading={turnOn.saving} variant="outline" testID="section-turn-on" /> : null}
                </Section>
            ) : (
                <>
                    <ScreenIntro>{t('certificates.lead')}</ScreenIntro>
                    <Button
                        title={t('certificates.sell')} onPress={() => { if (!planGate('gift_certificates')) setSelling(true); }} fullWidth
                        leadingIcon={<Ionicons name="gift" size={18} color={colors.accent.onFill} />} testID="certificate-new"
                    />
                </>
            )}
            {first && first.active > 0 ? (
                <View style={styles.owed}>
                    <StatTile label={t('certificates.owed')} value={money(first.owed)} tone="accent" icon="hourglass-outline" testID="certificates-owed" />
                    <Text style={styles.note}>{t('certificates.owed.note', { count: first.active })}</Text>
                </View>
            ) : null}
            <SegmentedTabs
                tabs={[{ key: 'active' as const, label: t('certificates.tab.active') }, { key: 'finished' as const, label: t('certificates.tab.finished') }]}
                value={tab}
                onChange={setTab}
                testID="certificates-tabs"
            />
            <FormField label={t('certificates.search')} value={typed} onChangeText={setTyped} autoCorrect={false} testID="certificates-search" />
            {query.isLoading ? <SkeletonList rows={4} avatar={false} /> : query.isError && items.length === 0 ? (
                <LoadError title={t('certificates.loadError')} onRetry={() => void query.refetch()} />
            ) : items.length === 0 ? (
                <EmptyState compact icon="gift-outline" title={t(search ? 'certificates.empty.search' : tab === 'finished' ? 'certificates.empty.finished' : 'certificates.empty')} />
            ) : (
                <View style={{ opacity: query.isPlaceholderData ? 0.6 : 1 }}>
                    <ListGroup>
                        {items.map((item) => (
                            <ListRow
                                key={item.id}
                                title={item.recipientName || t('certificates.noName')}
                                subtitle={[
                                    item.giverName ? t('certificates.from', { name: item.giverName }) : null, spellCertificateCode(item.code),
                                    t('certificates.until', { date: formatYmd(item.validUntil, locale) }),
                                    item.state === 'active' && item.used > 0 ? t('certificates.leftOf', { left: money(item.left), amount: money(item.amount) }) : null,
                                ].filter(Boolean).join(' · ')}
                                subtitleNumberOfLines={3}
                                value={money(item.state === 'active' ? item.left : item.amount)}
                                trailing={item.state === 'active' ? undefined : <StatusPill label={t(`certificates.state.${item.state}`)} tone={CERTIFICATE_TONE[item.state]} />}
                                onPress={() => setOpened({ id: item.id, fresh: false })}
                                testID={`certificate-${item.id}`}
                            />
                        ))}
                    </ListGroup>
                </View>
            )}
            {query.hasNextPage ? <Button title={t('certificates.more')} onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} variant="outline" fullWidth testID="certificates-more" /> : null}

            <SellCertificateSheet
                bizId={bizId}
                visible={selling}
                // Also after a lost answer: what was sold is seen in the list and is not sold again.
                onClose={() => { setSelling(false); invalidateCertificates(queryClient, bizId); }}
                onSold={(certificate) => {
                    setSelling(false);
                    setTyped('');
                    setTab('active');
                    invalidateCertificates(queryClient, bizId);
                    setOpened({ id: certificate.id, fresh: true });
                }}
            />
            <CertificateSheet bizId={bizId} bizName={bizName} tz={tz} opened={opened} onClose={() => setOpened(null)} />
        </Screen>
    );
}

const styles = StyleSheet.create({
    owed: { gap: space.sm },
    note: { ...typeScale.caption, color: colors.text.secondary },
});
