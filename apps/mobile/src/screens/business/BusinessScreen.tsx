import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { RankingBadge } from '@shared-client/rankings';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';

import { AudienceSalonHint, AudienceSwitch } from '../../components/AudienceControls';
import ActionBar from '../../components/ui/ActionBar';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import EnterView from '../../components/ui/EnterView';
import ErrorState from '../../components/ui/ErrorState';
import { ListGroup } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import RankingBadgeChip from '../../components/ui/RankingBadgeChip';
import { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import SalonCover from '../../components/ui/SalonCover';
import SalonLogo from '../../components/ui/SalonLogo';
import SalonRating from '../../components/ui/SalonRating';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonBlock, SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { useStaffRankingBadges } from '../../hooks/useStaffRankingBadges';
import { translatePlural, useLanguage, type MobileI18nKey } from '../../i18n';
import { trackMobileEvent } from '../../lib/analytics';
import { createNavigationHeaderTitle } from '../../navigation/mainNavigatorConfig';
import type { RootStackParamList } from '../../navigation/types';
import WalkInQueueEntry from '../queue/WalkInQueueEntry';
import { shortAddress } from '../../utils/address';
import { formatPhone } from '../../utils/format';
import { formatStaffName, getServiceName } from '../../utils/i18n';
import {
    businessAudienceView,
    DIRECTORY_LINK_KEYS,
    emailHref,
    formatPromotionDate,
    formatServicePrice,
    phoneHref,
    promotionDescription,
    promotionTitle,
    resolvePublicContacts,
    sanitizeDirectoryLinks,
    whatsAppHref,
    type BusinessPageBranch,
    type BusinessPageData,
    type BusinessPageService,
    type DirectoryLinkKey,
    type PublicContacts,
} from './businessPageModel';
import { styles } from './businessScreenStyles';
import { useBusinessPageData } from './useBusinessPageData';

type BusinessRoute = RouteProp<RootStackParamList, 'Business'>;
type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

/** Promotions shown on the page; «Все акции» opens the rest. */
const PROMOTIONS_PREVIEW = 2;
/** Client screens breathe more than workspace screens: 32 between sections. */
const CLIENT_SECTION_GAP = space.xxxl;

const DIRECTORY_LINK_LABELS: Record<DirectoryLinkKey, MobileI18nKey> = {
    instagram: 'discovery.business.link.instagram',
    two_gis: 'discovery.business.link.twoGis',
    google_maps: 'discovery.business.link.googleMaps',
    yandex_maps: 'discovery.business.link.yandexMaps',
};

/**
 * The public business page (C2, C7), as the web /b/<slug>, laid out as a storefront (client design
 * §4.2): identity, services with prices (a row starts booking), masters (a card starts booking with
 * them), branches with route and call, promotions only when there are any, and one «Записаться».
 * Needs no account.
 */
export default function BusinessScreen() {
    const route = useRoute<BusinessRoute>();
    const navigation = useNavigation<RootNavigation>();
    const { slug, previewName } = route.params ?? { slug: '' };
    const { t } = useLanguage();
    const query = useBusinessPageData(slug);
    const bizId = query.data?.business.id;
    // The master ranking badge (docs/RATINGS_V2.md §3); a failed read shows none.
    const rankingBadges = useStaffRankingBadges((query.data?.staff ?? []).map((person) => person.id));
    const headerName = query.data?.business.name ?? previewName;

    // The salon's name is the header title (no «КАТАЛОГ / О бизнесе» overline pair).
    useLayoutEffect(() => {
        if (!headerName) return;
        navigation.setOptions?.({ title: headerName, headerTitle: createNavigationHeaderTitle(headerName) });
    }, [headerName, navigation]);

    useEffect(() => {
        if (bizId) {
            trackMobileEvent({ eventType: 'business_page_view', bizId });
        }
    }, [bizId]);

    if (query.isLoading) {
        return (
            <Screen testID="business-page-loading">
                <View
                    style={styles.loading}
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel={t('discovery.business.loading')}
                >
                    <View style={styles.identityTop}>
                        <SkeletonBlock width={72} height={72} radius={18} />
                        <View style={styles.identityText}>
                            <SkeletonBlock width="70%" height={20} />
                            <SkeletonBlock width="40%" height={12} />
                        </View>
                    </View>
                    <SkeletonList rows={4} avatar={false} />
                </View>
            </Screen>
        );
    }

    if (query.isError) {
        return (
            <Screen>
                <ErrorState
                    title={t('discovery.business.errorTitle')}
                    message={t('discovery.business.errorMessage')}
                    retryLabel={t('discovery.business.retry')}
                    onRetry={() => void query.refetch()}
                />
            </Screen>
        );
    }

    if (!query.data) {
        return (
            <Screen>
                <EmptyState
                    icon="search"
                    title={t('discovery.business.notFoundTitle')}
                    message={t('discovery.business.notFoundMessage')}
                    action={
                        <Button
                            title={t('discovery.business.backHome')}
                            onPress={() => navigation.navigate('Main', { screen: 'Home' })}
                            variant="outline"
                            fullWidth
                        />
                    }
                />
            </Screen>
        );
    }

    const openBooking = () =>
        navigation.navigate('Booking', { slug: query.data!.business.slug, previewName: query.data!.business.name });
    const openBookingWith = (preset: { branch?: string; staff?: string; service?: string }) =>
        navigation.navigate('Booking', { slug: query.data!.business.slug, previewName: query.data!.business.name, ...preset });

    return (
        <BusinessPageContent
            data={query.data}
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            rankingBadges={rankingBadges}
            onBook={openBooking}
            onBookWith={openBookingWith}
            onJoinQueue={(branchId) => navigation.navigate('QueueJoin', { slug: query.data!.business.slug, branchId })}
            onOpenMap={() => navigation.navigate('Map')}
            onOpenPromotions={() =>
                navigation.navigate('Promotions', { slug: query.data!.business.slug, previewName: query.data!.business.name })}
        />
    );
}

export function BusinessPageContent({
    data,
    refreshing = false,
    onRefresh,
    onBook,
    onBookWith,
    onJoinQueue,
    onOpenMap,
    onOpenPromotions,
    rankingBadges,
}: {
    data: BusinessPageData;
    /** The masters' ranking badges by staff id (useStaffRankingBadges); none while loading or after a failure. */
    rankingBadges?: Record<string, RankingBadge>;
    refreshing?: boolean;
    onRefresh?: () => void;
    onBook: () => void;
    /**
     * A service row or a master card starts the flow with what it knows: the branch (a service offered
     * in one branch only, a master's branch), that service preselected on «Услуга», and the master.
     */
    onBookWith?: (preset: { branch?: string; staff?: string; service?: string }) => void;
    /** «Встать в очередь» of the live queue block (shown only when the salon takes clients in its queue). */
    onJoinQueue?: (branchId: string | null) => void;
    onOpenMap: () => void;
    /** The website's /b/<slug>/promotions page: every promotion by branch with its dates. */
    onOpenPromotions?: () => void;
}) {
    const { t, locale } = useLanguage();
    const { business, branches, staff, promotions } = data;
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the services for the client's side or for everyone.
    const { audience } = useAudience();
    const { services, salonSide, showSwitch: showAudienceSwitch } = businessAudienceView(business, data.services, audience);
    const hasBranches = branches.length > 0;
    const branchName = (branchId: string) => {
        const branch = branches.find((item) => item.id === branchId);
        return branch ? formatStaffName(branch.name, locale) : null;
    };
    const businessContacts = resolvePublicContacts(business);
    const businessPhone = businessContacts.phone ?? business.phones?.[0] ?? null;
    const contacts = { ...businessContacts, phone: businessPhone };
    const bookWith = (preset: { branch?: string; staff?: string; service?: string }) => (onBookWith ? onBookWith(preset) : onBook());

    // Package 3, as the website: nobody can book this business yet. A calm «getting ready» state
    // instead of empty sections and zero counters.
    if (data.bookable === false) {
        const hasContacts = Boolean(contacts.phone || contacts.whatsapp || contacts.email || contacts.website);
        return (
            <Screen testID="business-page-not-ready" refreshing={refreshing} onRefresh={onRefresh} gap={CLIENT_SECTION_GAP}>
                <BusinessIdentity data={data} />
                <EmptyState
                    icon="time-outline"
                    title={t('discovery.business.notReady.title')}
                    message={t('discovery.business.notReady.description')}
                />
                {hasContacts ? (
                    <Section title={t('discovery.business.notReady.contactsHint')} testID="business-not-ready-contacts">
                        <ContactActions contacts={contacts} />
                    </Section>
                ) : null}
            </Screen>
        );
    }

    // Salon-wide ways to reach it besides the branch «Позвонить»: WhatsApp, e-mail, website.
    const extraContacts = { ...contacts, phone: hasBranches ? null : contacts.phone };
    const hasExtraContacts = Boolean(extraContacts.phone || extraContacts.whatsapp || extraContacts.email || extraContacts.website);
    const serviceRows = groupServicesAcrossBranches(services);

    return (
        <Screen
            testID="business-page"
            refreshing={refreshing}
            onRefresh={onRefresh}
            gap={CLIENT_SECTION_GAP}
            footer={hasBranches ? (
                <ActionBar
                    primary={{
                        title: t('discovery.business.book'),
                        onPress: onBook,
                        accessibilityHint: t('discovery.business.bookHint'),
                    }}
                />
            ) : undefined}
        >
            <BusinessIdentity data={data} />

            {hasBranches ? null : (
                <Text style={styles.notice} accessibilityRole="text">
                    {t('discovery.business.noBranches')}
                </Text>
            )}

            {hasBranches && onJoinQueue ? <WalkInQueueEntry bizId={business.id} onJoin={onJoinQueue} /> : null}

            {data.services.length > 0 ? (
                <Section title={t('discovery.business.services')} testID="business-services">
                    {showAudienceSwitch ? <AudienceSwitch testID="business-audience" compact /> : null}
                    {salonSide ? <AudienceSalonHint side={salonSide} /> : serviceRows.length > 0 ? (
                        <ListGroup>
                            {serviceRows.map((row) => {
                                const name = getServiceName(row.service, locale);
                                const meta = [
                                    t('discovery.business.duration', { minutes: row.service.duration_min }),
                                    row.branchIds.length > 1
                                        ? translatePlural(t, 'discovery.business.inBranches', row.branchIds.length)
                                        : branches.length > 1 ? branchName(row.branchIds[0]) : null,
                                ].filter(Boolean).join(' · ');
                                const price = formatServicePrice(row.service, t);
                                return (
                                    <MotionPressable
                                        key={row.key}
                                        onPress={hasBranches ? () => bookWith(row.branchIds.length === 1 ? { branch: row.branchIds[0], service: row.service.id } : {}) : undefined}
                                        disabled={!hasBranches}
                                        accessibilityLabel={[name, meta, price].join(', ')}
                                        accessibilityHint={t('discovery.business.serviceBookHint')}
                                        style={styles.row}
                                        testID={`business-service-${row.service.id}`}
                                    >
                                        <View style={styles.flex}>
                                            <Text style={styles.itemTitle} numberOfLines={2}>{name}</Text>
                                            <Text style={styles.itemMeta} numberOfLines={1}>{meta}</Text>
                                        </View>
                                        <Text style={styles.price}>{price}</Text>
                                    </MotionPressable>
                                );
                            })}
                        </ListGroup>
                    ) : null}
                </Section>
            ) : null}

            {staff.length > 0 ? (
                <Section title={t('discovery.business.masters')} testID="business-staff">
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={styles.bleed}
                        contentContainerStyle={styles.bleedContent}
                    >
                        {staff.map((person, index) => {
                            const name = formatStaffName(person.full_name, locale);
                            return (
                                <EnterView key={person.id} index={index}>
                                    <MotionPressable
                                        onPress={hasBranches ? () => bookWith({ branch: person.branch_id, staff: person.id }) : undefined}
                                        disabled={!hasBranches}
                                        accessibilityLabel={[name, reviewRatingA11yLabel(t, person)].join(', ')}
                                        accessibilityHint={t('discovery.business.masterBookHint')}
                                        style={styles.masterCard}
                                        testID={`business-master-${person.id}`}
                                    >
                                        <Avatar name={name} uri={person.avatar_url} size={56} />
                                        <Text style={styles.masterName} numberOfLines={2}>{name}</Text>
                                        <SalonRating review_avg={person.review_avg} review_count={person.review_count} />
                                        <RankingBadgeChip badge={rankingBadges?.[person.id]} />
                                    </MotionPressable>
                                </EnterView>
                            );
                        })}
                    </ScrollView>
                </Section>
            ) : null}

            {hasBranches ? (
                <Section title={t('discovery.business.branches')} testID="business-branches">
                    <ListGroup>
                        {branches.map((branch) => (
                            <BranchRow key={branch.id} data={data} branch={branch} onOpenMap={onOpenMap} />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            {promotions.length > 0 ? (
                <Section
                    title={t('discovery.business.promotions')}
                    testID="business-promotions"
                    right={onOpenPromotions ? (
                        <SectionLink
                            label={t('discovery.business.allPromotions')}
                            hint={t('parity.promotions.openAllHint')}
                            onPress={onOpenPromotions}
                        />
                    ) : undefined}
                >
                    <ListGroup inset>
                        {promotions.slice(0, PROMOTIONS_PREVIEW).map((promotion) => {
                            const description = promotionDescription(promotion, locale);
                            const validTo = formatPromotionDate(promotion.valid_to);
                            const branch = branches.length > 1 ? branchName(promotion.branch_id) : null;
                            return (
                                <View key={promotion.id} style={styles.row}>
                                    <View style={styles.promotionIcon}>
                                        <Ionicons name="pricetag-outline" size={18} color={colors.tone.promo.fg} />
                                    </View>
                                    <View style={styles.flex}>
                                        <Text style={styles.itemTitle}>{promotionTitle(promotion, t)}</Text>
                                        {description ? <Text style={styles.itemText} numberOfLines={2}>{description}</Text> : null}
                                        {branch || validTo ? (
                                            <Text style={styles.itemMeta}>
                                                {[branch, validTo ? t('discovery.business.promotionValidTo', { date: validTo }) : null]
                                                    .filter(Boolean)
                                                    .join(' · ')}
                                            </Text>
                                        ) : null}
                                    </View>
                                </View>
                            );
                        })}
                    </ListGroup>
                </Section>
            ) : null}

            {hasExtraContacts ? (
                <Section title={t('discovery.business.contacts')} testID="business-contacts">
                    <ContactActions contacts={extraContacts} />
                </Section>
            ) : null}
        </Screen>
    );
}

/**
 * The salon's identity on the page, no card (client design §4.2): the cover when there is one, then
 * logo or monogram, name, rating or «Новый салон», the number of branches, and the description
 * (three lines with «Ещё»).
 */
function BusinessIdentity({ data }: { data: BusinessPageData }) {
    const { t } = useLanguage();
    const { business, branches } = data;
    const [expanded, setExpanded] = useState(false);
    const [canExpand, setCanExpand] = useState(false);
    return (
        <View style={styles.identity} testID="business-identity">
            <SalonCover uri={business.cover_url} testID="business-cover" />
            <View style={styles.identityTop}>
                <SalonLogo name={business.name} uri={business.logo_url} size={72} testID="business-logo" />
                <View style={styles.identityText}>
                    <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>{business.name}</Text>
                    <View accessible accessibilityLabel={reviewRatingA11yLabel(t, business)}>
                        <SalonRating
                            review_avg={business.review_avg}
                            review_count={business.review_count}
                            newLabel={t('discovery.business.newSalon')}
                        />
                    </View>
                    {branches.length > 1 ? (
                        <Text style={styles.itemMeta}>{translatePlural(t, 'discovery.business.branchCount', branches.length)}</Text>
                    ) : null}
                </View>
            </View>
            {business.description ? (
                <View style={styles.description}>
                    <Text
                        style={styles.metaText}
                        numberOfLines={expanded ? undefined : 3}
                        onTextLayout={(event) => {
                            if (!expanded && event.nativeEvent.lines.length >= 3) setCanExpand(true);
                        }}
                        testID="business-description"
                    >
                        {business.description}
                    </Text>
                    {canExpand ? (
                        <SectionLink
                            label={t(expanded ? 'discovery.business.showLess' : 'discovery.business.showMore')}
                            onPress={() => setExpanded((value) => !value)}
                        />
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

function SectionLink({ label, hint, onPress }: { label: string; hint?: string; onPress: () => void }) {
    return (
        <Pressable
            onPress={onPress}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={hint}
            style={({ pressed }) => [styles.sectionLink, pressed ? styles.pressed : null]}
        >
            <Text style={styles.sectionLinkText}>{label}</Text>
        </Pressable>
    );
}

/**
 * One branch in the group: name and short address, «Маршрут» and «Позвонить» as 44 dp icon buttons,
 * and the salon's directory links under it. The route opens the branch's own map link (2ГИС,
 * Google, Яндекс) or, without one, the app's map.
 */
function BranchRow({ data, branch, onOpenMap }: { data: BusinessPageData; branch: BusinessPageBranch; onOpenMap: () => void }) {
    const { t, locale } = useLanguage();
    const links = sanitizeDirectoryLinks(branch.directory_links);
    const linkKeys = DIRECTORY_LINK_KEYS.filter((key) => links[key]);
    const routeLink = links.two_gis ?? links.google_maps ?? links.yandex_maps ?? null;
    const phone = resolvePublicContacts(data.business, branch).phone;
    const name = formatStaffName(branch.name, locale);
    const address = shortAddress(branch.address);
    return (
        <View style={styles.branchRow} testID={`business-branch-${branch.id}`}>
            <View style={styles.branchTop}>
                <View
                    style={styles.flex}
                    accessible
                    accessibilityLabel={[name, branch.address, reviewRatingA11yLabel(t, branch)].filter(Boolean).join(', ')}
                >
                    <Text style={styles.itemTitle} numberOfLines={2}>{name}</Text>
                    {address ? <Text style={styles.itemMeta} numberOfLines={1}>{address}</Text> : null}
                </View>
                <IconAction
                    icon="navigate-outline"
                    label={t('discovery.business.routeLabel', { name })}
                    onPress={() => (routeLink ? void Linking.openURL(routeLink) : onOpenMap())}
                />
                {phone ? (
                    <IconAction
                        icon="call-outline"
                        label={t('discovery.business.callLabel', { name })}
                        onPress={() => void Linking.openURL(phoneHref(phone))}
                    />
                ) : null}
            </View>
            {linkKeys.length > 0 ? (
                <View style={styles.chips}>
                    {linkKeys.map((key) => (
                        <LinkChip
                            key={key}
                            label={t(DIRECTORY_LINK_LABELS[key])}
                            icon="open-outline"
                            onPress={() => void Linking.openURL(links[key]!)}
                        />
                    ))}
                </View>
            ) : null}
        </View>
    );
}

function IconAction({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
    return (
        <MotionPressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.iconAction}>
            <Ionicons name={icon} size={20} color={colors.accent.text} accessible={false} importantForAccessibility="no" />
        </MotionPressable>
    );
}

/** The same service offered in several branches is one row («в 2 филиалах»), not one row per branch. */
function groupServicesAcrossBranches(services: readonly BusinessPageService[]) {
    const rows: { key: string; service: BusinessPageService; branchIds: string[] }[] = [];
    const byKey = new Map<string, (typeof rows)[number]>();
    for (const service of services) {
        const key = [service.name_ru.trim().toLowerCase(), service.duration_min, service.price_from ?? '', service.price_to ?? ''].join('|');
        const existing = byKey.get(key);
        if (existing) {
            if (!existing.branchIds.includes(service.branch_id)) existing.branchIds.push(service.branch_id);
            continue;
        }
        const row = { key: service.id, service, branchIds: [service.branch_id] };
        byKey.set(key, row);
        rows.push(row);
    }
    return rows;
}

function ContactActions({ contacts }: { contacts: PublicContacts }) {
    const { t } = useLanguage();
    const actions: { key: string; label: string; icon: keyof typeof Ionicons.glyphMap; href: string }[] = [];

    if (contacts.phone) actions.push({ key: 'phone', label: formatPhone(contacts.phone), icon: 'call-outline', href: phoneHref(contacts.phone) });
    if (contacts.whatsapp) actions.push({ key: 'whatsapp', label: t('discovery.business.contact.whatsapp'), icon: 'logo-whatsapp', href: whatsAppHref(contacts.whatsapp) });
    if (contacts.email) actions.push({ key: 'email', label: contacts.email, icon: 'mail-outline', href: emailHref(contacts.email) });
    if (contacts.website) actions.push({ key: 'website', label: t('discovery.business.contact.website'), icon: 'globe-outline', href: contacts.website });

    if (actions.length === 0) return null;

    return (
        <View style={styles.chips}>
            {actions.map((action) => (
                <LinkChip key={action.key} label={action.label} icon={action.icon} onPress={() => void Linking.openURL(action.href)} />
            ))}
        </View>
    );
}

function LinkChip({ label, icon, onPress }: { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
    return (
        <MotionPressable onPress={onPress} style={styles.chip} accessibilityRole="link" accessibilityLabel={label}>
            <Ionicons name={icon} size={16} color={colors.accent.text} accessible={false} importantForAccessibility="no" />
            <Text style={styles.chipText} numberOfLines={1}>{label}</Text>
        </MotionPressable>
    );
}
