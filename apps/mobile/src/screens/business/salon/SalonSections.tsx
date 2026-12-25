import { Ionicons } from '@expo/vector-icons';
import { closuresAheadNotices, weekHoursLines } from '@shared-client/branchHours';
import { closureSentences } from '@shared-client/branchClosures';
import type { RankingBadge } from '@shared-client/rankings';
import { sameText } from '@shared-client/sameText';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';

import Avatar from '../../../components/ui/Avatar';
import MotionPressable from '../../../components/ui/MotionPressable';
import RankingBadgeChip from '../../../components/ui/RankingBadgeChip';
import { reviewRatingA11yLabel } from '../../../components/ui/RatingBadge';
import SalonRating from '../../../components/ui/SalonRating';
import ServiceToggleRow from '../../../components/ui/ServiceToggleRow';
import { colors } from '../../../constants/colors';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { shortAddress } from '../../../utils/address';
import { formatPhone } from '../../../utils/format';
import { formatStaffName, getServiceName } from '../../../utils/i18n';
import {
    DIRECTORY_LINK_KEYS,
    emailHref,
    formatServicePrice,
    phoneHref,
    resolvePublicContacts,
    sanitizeDirectoryLinks,
    whatsAppHref,
    type BusinessPageBranch,
    type BusinessPageBusiness,
    type BusinessPageService,
    type BusinessPageStaff,
    type DirectoryLinkKey,
    type PublicContacts,
} from '../businessPageModel';
import type { BranchHoursInfo } from './salonHours';
import type { ServiceGroup } from './salonModel';
import { salonStyles as styles } from './salonStyles';

export type SalonTabKey = 'services' | 'masters' | 'branches' | 'about';

const TAB_LABELS: Record<SalonTabKey, MobileI18nKey> = {
    services: 'discovery.business.services',
    masters: 'discovery.business.masters',
    branches: 'discovery.business.branches',
    about: 'discovery.salon.tab.about',
};

/**
 * Anchor tabs (direction C §5.2): sticky under the header on the canvas with a hairline bottom; the
 * active tab has ink text and a 2 dp ink underline. A tap scrolls to the section; scrolling moves
 * the active tab. Tabs never animate.
 */
export function AnchorTabs({ tabs, active, onPress }: {
    tabs: readonly SalonTabKey[];
    active: SalonTabKey;
    onPress: (key: SalonTabKey) => void;
}) {
    const { t } = useLanguage();
    return (
        <View style={styles.tabsBar} accessibilityRole="tablist" accessibilityLabel={t('discovery.salon.tabs')} testID="business-tabs">
            {tabs.map((key) => {
                const selected = key === active;
                return (
                    <Pressable
                        key={key}
                        onPress={() => onPress(key)}
                        accessibilityRole="tab"
                        accessibilityState={{ selected }}
                        accessibilityLabel={t(TAB_LABELS[key])}
                        style={[styles.tab, selected ? styles.tabActive : null]}
                        testID={`business-tab-${key}`}
                    >
                        <Text style={[styles.tabLabel, selected ? styles.tabLabelActive : null]} numberOfLines={1}>{t(TAB_LABELS[key])}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

/**
 * The service picker (direction C §3.5): groups by specialty, each row a checkbox with +/✓; a row
 * that cannot join the current choice is dimmed with «Нельзя совместить с выбранным». With a master
 * preset, the chip «Мастер: … ×» sits over the list.
 */
export function ServicePicker({ groups, selectedIds, blockedIds, onToggle, master, onClearMaster }: {
    groups: readonly ServiceGroup<BusinessPageService>[];
    selectedIds: readonly string[];
    blockedIds: ReadonlySet<string>;
    onToggle: (serviceId: string) => void;
    master: string | null;
    onClearMaster: () => void;
}) {
    const { t, locale } = useLanguage();
    return (
        <View>
            {master ? (
                <View style={styles.filterChip} testID="business-master-filter">
                    <Text style={styles.filterChipText} numberOfLines={1}>
                        {t('discovery.salon.masterFilter.prefix')}
                        <Text style={styles.filterChipStrong}>{master}</Text>
                    </Text>
                    <Pressable
                        onPress={onClearMaster}
                        accessibilityRole="button"
                        accessibilityLabel={t('discovery.salon.masterFilter.remove')}
                        style={styles.filterChipClear}
                        testID="business-master-filter-clear"
                    >
                        <Ionicons name="close" size={18} color={colors.text.primary} />
                    </Pressable>
                </View>
            ) : null}
            {groups.map((group, index) => (
                <View key={group.slug ?? 'other'} testID={`business-group-${group.slug ?? 'other'}`}>
                    {groups.length > 1 ? (
                        <Text style={[styles.groupLabel, index === 0 ? styles.groupLabelFirst : null]} accessibilityRole="header">
                            {group.slug ? t(`discovery.specialty.${group.slug}` as MobileI18nKey) : t('discovery.salon.group.other')}
                        </Text>
                    ) : null}
                    <View style={styles.serviceList}>
                        {group.services.map((service) => (
                            <ServiceToggleRow
                                key={service.id}
                                name={getServiceName(service, locale)}
                                duration={t('discovery.business.duration', { minutes: service.duration_min })}
                                price={formatServicePrice(service, t)}
                                selected={selectedIds.includes(service.id)}
                                notCombinable={blockedIds.has(service.id)}
                                onToggle={() => onToggle(service.id)}
                                testID={`business-service-${service.id}`}
                            />
                        ))}
                    </View>
                </View>
            ))}
        </View>
    );
}

/** Masters of the branch as cards 150 wide; a tap sets the master filter over the services. */
export function MasterCards({ staff, selectedId, rankingBadges, onPick }: {
    staff: readonly BusinessPageStaff[];
    selectedId: string | null;
    rankingBadges?: Record<string, RankingBadge>;
    onPick: (staffId: string) => void;
}) {
    const { t, locale } = useLanguage();
    return (
        <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.bleedContent}>
            {staff.map((person) => {
                const name = formatStaffName(person.full_name, locale);
                const selected = person.id === selectedId;
                return (
                    <MotionPressable
                        key={person.id}
                        onPress={() => onPick(person.id)}
                        animateColors
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={[name, reviewRatingA11yLabel(t, person)].filter(Boolean).join(', ')}
                        accessibilityHint={t('discovery.salon.masterHint')}
                        style={[styles.masterCard, selected ? styles.masterCardSelected : null]}
                        testID={`business-master-${person.id}`}
                    >
                        <Avatar name={name} uri={person.avatar_url} size={40} />
                        <Text style={styles.masterName} numberOfLines={2}>{name}</Text>
                        <SalonRating review_avg={person.review_avg} review_count={person.review_count} />
                        <RankingBadgeChip badge={rankingBadges?.[person.id]} />
                    </MotionPressable>
                );
            })}
        </ScrollView>
    );
}

const DIRECTORY_LINK_LABELS: Record<DirectoryLinkKey, MobileI18nKey> = {
    instagram: 'discovery.business.link.instagram',
    two_gis: 'discovery.business.link.twoGis',
    google_maps: 'discovery.business.link.googleMaps',
    yandex_maps: 'discovery.business.link.yandexMaps',
};

/**
 * One branch: name and short address, «Маршрут» and «Позвонить» as 44 dp outline icon buttons, the
 * salon's directory links under it. The route opens the branch's own map link (2ГИС, Google, Яндекс)
 * or, without one, the app's map.
 */
export function BranchRow({ business, branch, hours = null, today, onOpenMap }: {
    business: BusinessPageBusiness;
    branch: BusinessPageBranch;
    /** The hours by weekday and the closed dates; null while they load or when they could not be read. */
    hours?: BranchHoursInfo | null;
    /** The salon's own calendar day. */
    today: string;
    onOpenMap: () => void;
}) {
    const { t, locale } = useLanguage();
    const links = sanitizeDirectoryLinks(branch.directory_links);
    const linkKeys = DIRECTORY_LINK_KEYS.filter((key) => links[key]);
    const routeLink = links.two_gis ?? links.google_maps ?? links.yandex_maps ?? null;
    const phone = resolvePublicContacts(business, branch).phone;
    const name = formatStaffName(branch.name, locale);
    // The address only when it says more than the name (audit U19).
    const short = shortAddress(branch.address);
    const address = sameText(short, name) ? null : short;
    return (
        <View style={styles.branchRow} testID={`business-branch-${branch.id}`}>
            <View style={styles.branchTop}>
                <View
                    style={styles.flex}
                    accessible
                    accessibilityLabel={[name, address, reviewRatingA11yLabel(t, branch)].filter(Boolean).join(', ')}
                >
                    <Text style={styles.branchName} numberOfLines={2}>{name}</Text>
                    {address ? <Text style={styles.meta} numberOfLines={1}>{address}</Text> : null}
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
            {hours ? <BranchHours hours={hours} today={today} /> : null}
            {linkKeys.length > 0 ? (
                <View style={styles.chips}>
                    {linkKeys.map((key) => (
                        <LinkChip key={key} label={t(DIRECTORY_LINK_LABELS[key])} icon="open-outline" onPress={() => void Linking.openURL(links[key]!)} />
                    ))}
                </View>
            ) : null}
        </View>
    );
}

/** «Пн–Пт 09:00–20:00», «Сб 10:00–18:00», «Вс выходной» with today in ink, and the dates the branch is closed for in the next two weeks. */
function BranchHours({ hours, today }: { hours: BranchHoursInfo; today: string }) {
    const { t, locale } = useLanguage();
    const lines = weekHoursLines(hours.week, locale, today);
    const closed = closuresAheadNotices(hours.closures, today, locale, t);
    if (!lines.length && !closed.length) return null;
    const said = lines.map((line) => ({ ...line, label: line.daily ? t('discovery.salon.hoursDaily') : line.days, text: line.allDay ? t('discovery.salon.hoursAllDay') : line.hours ?? t('discovery.salon.hoursDayOff') }));
    return (
        <View style={styles.hours} testID="business-branch-hours">
            {said.length > 0 ? (
                <View accessible accessibilityLabel={`${t('discovery.salon.hours')}: ${said.map((line) => `${line.label} ${line.text}`).join('; ')}`}>
                    {said.map((line) => (
                        <View key={line.days} style={styles.hoursLine}>
                            <Text style={[styles.hoursDays, line.today ? styles.hoursToday : null]}>{line.label}</Text>
                            <Text style={[styles.hoursText, line.today ? styles.hoursToday : null]}>{line.text}</Text>
                        </View>
                    ))}
                </View>
            ) : null}
            {closed.map((notice) => <Text key={notice.text} style={styles.hoursClosed}>{closureSentences(notice.text, notice.note)}</Text>)}
        </View>
    );
}

function IconAction({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
    return (
        <MotionPressable onPress={onPress} scale="small" accessibilityRole="button" accessibilityLabel={label} style={styles.iconAction}>
            <Ionicons name={icon} size={20} color={colors.accent.text} accessible={false} importantForAccessibility="no" />
        </MotionPressable>
    );
}

/** The salon description: four lines with «Ещё». */
export function AboutText({ text }: { text: string }) {
    const { t } = useLanguage();
    const [expanded, setExpanded] = useState(false);
    const [canExpand, setCanExpand] = useState(false);
    return (
        <View style={styles.aboutWrap}>
            <Text
                style={styles.about}
                numberOfLines={expanded ? undefined : 4}
                onTextLayout={(event) => {
                    if (!expanded && event.nativeEvent.lines.length >= 4) setCanExpand(true);
                }}
                testID="business-description"
            >
                {text}
            </Text>
            {canExpand ? (
                <Pressable
                    onPress={() => setExpanded((value) => !value)}
                    accessibilityRole="button"
                    accessibilityLabel={t(expanded ? 'discovery.business.showLess' : 'discovery.business.showMore')}
                    style={styles.textAction}
                >
                    <Text style={styles.textActionLabel}>{t(expanded ? 'discovery.business.showLess' : 'discovery.business.showMore')}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

/** WhatsApp, e-mail, the website (and the phone when there is no branch row to call from). */
export function ContactActions({ contacts }: { contacts: PublicContacts }) {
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
