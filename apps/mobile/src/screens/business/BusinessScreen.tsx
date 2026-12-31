import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { sideForMaster } from '@shared-client/audience';
import { localDayAndMinutes } from '@shared-client/availability';
import { closedDayText, readClosedDay } from '@shared-client/branchClosures';
import { homeToday } from '@shared-client/homePlates';
import type { RankingBadge } from '@shared-client/rankings';
import { openedByLink } from '@shared-client/shareLinks';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
    RefreshControl,
    ScrollView,
    Text,
    View,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
} from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';

import { AudienceSalonHint, AudienceSwitch } from '../../components/AudienceControls';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import Screen from '../../components/ui/Screen';
import { SkeletonBlock, SkeletonList } from '../../components/ui/Skeleton';
import SummaryBar from '../../components/ui/SummaryBar';
import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { useAudience } from '../../contexts/AudienceContext';
import { useStaffRankingBadges } from '../../hooks/useStaffRankingBadges';
import { useLanguage } from '../../i18n';
import { trackMobileEvent } from '../../lib/analytics';
import { createNavigationHeaderTitle } from '../../navigation/mainNavigatorConfig';
import type { RootStackParamList } from '../../navigation/types';
import { formatStaffName, getServiceName } from '../../utils/i18n';
import { staffForBranch } from '../booking/bookingSelection';
import { useStaffCatalogue } from '../booking/useBookingStep3Staff';
import { useBookingWorkLocations } from '../booking/useBookingWorkLocations';
import { BusinessFavoriteButton } from '../favorites/FavoriteHeart';
import ClientBookingChat from './chat/ClientBookingChat';
import { useClientChatStatus } from './chat/useClientChatStatus';
import WalkInQueueEntry from '../queue/WalkInQueueEntry';
import {
    businessAudienceView,
    promotionLine,
    resolvePublicContacts,
    type BusinessPageData,
} from './businessPageModel';
import { panelStrip, useSalonAvailability, type SalonAvailabilityInput } from './salon/salonAvailability';
import { useSalonHours } from './salon/salonHours';
import {
    groupBySpecialty,
    initialBranchId,
    initialPanelDay,
    listedServices,
    mapSelectionToBranch,
    notCombinableIds,
    openingStateOf,
    preferredSpecialty,
    selectionForMaster,
    summaryTitle,
    type SalonRules,
} from './salon/salonModel';
import {
    AboutText,
    AnchorTabs,
    BranchRow,
    ContactActions,
    MasterCards,
    ServicePicker,
    type SalonTabKey,
} from './salon/SalonSections';
import { salonStyles as styles } from './salon/salonStyles';
import { AvailabilityPanel, BranchSwitch, PromotionLine, SalonIdentity } from './salon/SalonTop';
import { useBusinessPageData } from './useBusinessPageData';

type BusinessRoute = RouteProp<RootStackParamList, 'Business'>;
type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

/** What the page opens with (home row, map, «Лучшие мастера», back from «Время»): direction C §4.3. */
export type SalonPageParams = {
    branch?: string;
    specialty?: string;
    day?: string;
    staff?: string;
    service?: string[];
    /** What the person wrote on Home: the booking chat goes on from it. */
    ask?: string;
    /** 'staff': the notice «Вам ответили в чате» opens the conversation. */
    chat?: string;
    /** The booking just made from this page: the choice starts over (bookingFlowNavigation). */
    booked?: string;
};

/** «Выбрать время»: the flow entry with the branch, the ticked services, the master and the panel day. */
export type ChooseTimePreset = { branch: string; service: string[]; staff?: string; day?: string };

/**
 * The salon page of direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.2), the same page
 * as the website's /b/<slug>: identity, branch switch, the free-time panel from package S, the
 * service picker with the summary bar «1 услуга · 600–900 сом · Выбрать время», masters (a card sets
 * the master filter), branches, about. Needs no account.
 */
export default function BusinessScreen() {
    const route = useRoute<BusinessRoute>();
    const navigation = useNavigation<RootNavigation>();
    const { slug, previewName, branch, specialty, day, staff, service, ask, chat, booked } = route.params ?? { slug: '' };
    const { t } = useLanguage();
    const reduceMotion = useReducedMotion();
    const query = useBusinessPageData(slug);
    const chatStatus = useClientChatStatus(slug);
    const bizId = query.data?.business.id;
    // The master ranking badge (docs/RATINGS_V2.md §3); a failed read shows none.
    const rankingBadges = useStaffRankingBadges((query.data?.staff ?? []).map((person) => person.id));
    const headerName = query.data?.business.name ?? previewName;
    // The name fades into the header once the identity has scrolled away (§6 «Header title»).
    const [titleShown, setTitleShown] = useState(false);

    useLayoutEffect(() => {
        if (!headerName) return;
        const Title = createNavigationHeaderTitle(headerName);
        // An element, not null: with null the native header hides its back arrow together with the title.
        const EmptyTitle = () => <View />;
        function FadingTitle() {
            return (
                <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.select.duration)}>
                    <Title />
                </Animated.View>
            );
        }
        navigation.setOptions?.({ title: headerName, headerTitle: titleShown ? FadingTitle : EmptyTitle });
    }, [headerName, navigation, reduceMotion, titleShown]);

    useEffect(() => {
        if (bizId) {
            trackMobileEvent({ eventType: 'business_page_view', bizId });
        }
    }, [bizId]);

    if (query.isLoading) {
        return (
            <Screen testID="business-page-loading">
                <View style={styles.skeleton} accessible accessibilityRole="progressbar" accessibilityLabel={t('discovery.business.loading')}>
                    <View style={styles.identity}>
                        <SkeletonBlock width={72} height={72} radius={12} />
                        <View style={styles.identityText}>
                            {previewName ? <Text style={styles.title} numberOfLines={2}>{previewName}</Text> : <SkeletonBlock width="70%" height={22} />}
                            <SkeletonBlock width="50%" height={13} />
                        </View>
                    </View>
                    <SkeletonBlock height={104} radius={12} />
                    <View style={styles.skeletonRows}>
                        {[0, 1, 2, 3].map((index) => <SkeletonBlock key={index} height={64} radius={12} />)}
                    </View>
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
                            onPress={() => navigation.popTo('Main', { screen: 'Home' })}
                            variant="outline"
                            fullWidth
                        />
                    }
                />
            </Screen>
        );
    }

    const data = query.data;
    return (
        <BusinessPageContent
            data={data}
            params={{ branch, specialty, day, staff, service, ask, chat, booked }}
            chatLate={chatStatus.data === undefined}
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            rankingBadges={rankingBadges}
            onTitleVisible={setTitleShown}
            onChooseTime={(preset) => navigation.navigate('Booking', { slug: data.business.slug, previewName: data.business.name, ...preset })}
            onJoinQueue={(branchId) => navigation.navigate('QueueJoin', { slug: data.business.slug, branchId })}
            onOpenMap={() => navigation.navigate('Map')}
            onOpenPromotions={() => navigation.navigate('Promotions', { slug: data.business.slug, previewName: data.business.name })}
        />
    );
}

/** The calendar day and the minutes since midnight in the business zone now. */
const nowIn = (tz: string | null | undefined) => localDayAndMinutes(new Date(), resolveBusinessTimeZone(tz));

export function BusinessPageContent({
    data,
    params = {},
    chatLate = false,
    refreshing = false,
    onRefresh,
    onChooseTime,
    onJoinQueue,
    onOpenMap,
    onOpenPromotions,
    onTitleVisible,
    rankingBadges,
}: {
    data: BusinessPageData;
    params?: SalonPageParams;
    /** The page is drawn before it is known whether the salon has the booking chat. */
    chatLate?: boolean;
    /** The masters' ranking badges by staff id (useStaffRankingBadges); none while loading or after a failure. */
    rankingBadges?: Record<string, RankingBadge>;
    refreshing?: boolean;
    onRefresh?: () => void;
    onChooseTime: (preset: ChooseTimePreset) => void;
    /** «Встать в очередь» of the live queue block (shown only when the salon takes clients in its queue). */
    onJoinQueue?: (branchId: string | null) => void;
    onOpenMap: () => void;
    /** The website's /b/<slug>/promotions page: every promotion by branch with its dates. */
    onOpenPromotions?: () => void;
    /** The identity scrolled out of view (true) or back (false): the header shows the name. */
    onTitleVisible?: (visible: boolean) => void;
}) {
    const { t, locale } = useLanguage();
    const reduceMotion = useReducedMotion();
    const { business, branches, staff, promotions } = data;
    const { audience } = useAudience();
    const hasBranches = branches.length > 0;
    const businessContacts = resolvePublicContacts(business);
    const contacts = { ...businessContacts, phone: businessContacts.phone ?? business.phones?.[0] ?? null };

    const today = homeToday();
    const paramServices = (params.service ?? []).join(',');
    // The links on posters and in profiles are short and do not say where the master works.
    const opened = openedByLink({ branch: params.branch, staff: params.staff, services: params.service }, { branches, staff });
    const preticked = { serviceIds: params.service ?? [], services: data.services };
    /** The chat then takes its place below the services: what comes later does not move them away from under the finger (B-128). */
    const [chatBelow] = useState(chatLate);
    const [branchId, setBranchId] = useState<string | null>(() => initialBranchId(branches, opened.branch, preticked));
    const [selected, setSelected] = useState<string[]>(() => {
        const start = initialBranchId(branches, opened.branch, preticked);
        return (params.service ?? []).filter((id) => data.services.some((item) => item.id === id && item.branch_id === start));
    });
    const [staffId, setStaffId] = useState<string | null>(opened.staff);
    // The panel day: the `day` param, else today; «ближайшее: …» moves it.
    const [panelDay, setPanelDay] = useState(() => initialPanelDay(params.day, today));

    // New params on the same screen (a deep link, back from «Время» with other services): start over from them.
    const paramsKey = `${params.branch ?? ''}|${params.staff ?? ''}|${paramServices}|${params.day ?? ''}|${params.booked ?? ''}`;
    const appliedParams = useRef(paramsKey);
    useEffect(() => {
        if (appliedParams.current === paramsKey) return;
        appliedParams.current = paramsKey;
        const services = paramServices ? paramServices.split(',') : [];
        const start = initialBranchId(branches, opened.branch, { serviceIds: services, services: data.services });
        setBranchId(start);
        setSelected(services.filter((id) => data.services.some((item) => item.id === id && item.branch_id === start)));
        setStaffId(opened.staff);
        setPanelDay(initialPanelDay(params.day, homeToday()));
    }, [paramsKey, paramServices, opened.branch, opened.staff, params.day, branches, data.services]);

    // Who performs what at this branch: the flow's own reads (shared cache with «Услуга»/«Мастер»).
    const catalogue = useStaffCatalogue(hasBranches ? business.id : null);
    const locations = useBookingWorkLocations(hasBranches ? business.id : null, business.tz);
    const rules: SalonRules = useMemo(() => {
        if (!catalogue.data || !branchId) return null;
        if (locations.data) return { links: catalogue.data.links, staffAtBranch: staffForBranch(catalogue.data.staff, branchId, locations.data) };
        // Without the visiting days, the home masters of the branch.
        if (locations.error) return { links: catalogue.data.links, staffAtBranch: catalogue.data.staff.filter((person) => person.branch_id === branchId) };
        return null;
    }, [branchId, catalogue.data, locations.data, locations.error]);

    // What a chosen master does is known only with the rules: until then the list waits instead of showing everybody's services.
    const masterLoading = Boolean(staffId) && !rules && !catalogue.error;
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the services for the client's side or for everyone. A chosen master with nothing
    // for that side is shown with all they do, and the switch, which changes nothing then, is away.
    const side = useMemo(() => {
        if (!staffId) return audience;
        if (masterLoading) return null;
        const atBranch = data.services.filter((item) => item.branch_id === branchId);
        return sideForMaster(listedServices(atBranch, rules, staffId).map((item) => item.audience), audience);
    }, [staffId, masterLoading, data.services, branchId, rules, audience]);
    const { services: visibleServices, salonSide, showSwitch } = useMemo(
        () => businessAudienceView(business, data.services, side),
        [business, data.services, side],
    );
    const showAudienceSwitch = side === audience && showSwitch;
    const branchServices = useMemo(() => visibleServices.filter((item) => item.branch_id === branchId), [visibleServices, branchId]);
    // Ticked services the client can still see (the audience switch can hide some).
    const chosen = useMemo(() => selected.filter((id) => branchServices.some((item) => item.id === id)), [selected, branchServices]);
    const listed = useMemo(
        () => (masterLoading ? [] : listedServices(branchServices, rules, staffId)),
        [masterLoading, branchServices, rules, staffId],
    );
    const blocked = useMemo(() => notCombinableIds(listed, chosen, rules, staffId), [listed, chosen, rules, staffId]);
    const groups = useMemo(() => groupBySpecialty(listed, preferredSpecialty(params.specialty)), [listed, params.specialty]);
    const selectedServices = chosen
        .map((id) => data.services.find((item) => item.id === id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

    // Masters of the branch who take online bookings (the catalogue leaves out hidden ones).
    const bookable = catalogue.data ? new Set(catalogue.data.staff.map((person) => person.id)) : null;
    const branchStaff = staff.filter((person) => person.branch_id === branchId && (!bookable || bookable.has(person.id)));
    const master = staffId ? staff.find((person) => person.id === staffId) ?? null : null;
    const masterName = master ? formatStaffName(master.full_name, locale) : null;

    // Free time (package S): the panel day for the choice; today's hours for the opening state. The side to ask for is known
    // with the master's services, so with a side chosen the panel waits for them.
    const panelInput: SalonAvailabilityInput | null = branchId && !(masterLoading && audience)
        ? { slug: business.slug, branchId, day: panelDay, serviceIds: chosen, staffId, audience: side }
        : null;
    const openingInput: SalonAvailabilityInput | null = branchId
        ? { slug: business.slug, branchId, day: today, serviceIds: [], staffId: null, audience }
        : null;
    const panel = useSalonAvailability(hasBranches ? panelInput : null);
    const openingAnswer = useSalonAvailability(hasBranches ? openingInput : null);
    const hours = useSalonHours(business.slug, hasBranches);
    const salonNow = nowIn(business.tz);
    const openingRaw = openingAnswer.data && salonNow ? openingStateOf(openingAnswer.data.branch.hours, salonNow.minutes) : null;
    // «Сегодня выходной» never sits above a panel that shows free time today (as W3).
    const todayFree = panelDay === today && panel.data ? Boolean(panelStrip(panel.data, today, today)?.cells.some(Boolean)) : false;
    const opening = openingRaw?.kind === 'closedToday' && todayFree ? null : openingRaw;
    const closedToday = readClosedDay(openingAnswer.data?.branch.closure);
    const stripShown = useRef(false);
    const animateStrip = !stripShown.current;
    useEffect(() => {
        if (panel.data) stripShown.current = true;
    }, [panel.data]);

    const branchPromotions = promotions.filter((promotion) => promotion.branch_id === branchId);

    // Scrolling: the header title, the sticky anchor tabs and the active one.
    const scrollRef = useRef<ScrollView>(null);
    const sectionY = useRef<Partial<Record<SalonTabKey, number>>>({});
    const tabsHeight = useRef(0);
    const identityBottom = useRef(0);
    const titleVisible = useRef(false);
    const [activeTab, setActiveTab] = useState<SalonTabKey>('services');
    const tabs: SalonTabKey[] = ['services', ...(branchStaff.length > 0 ? ['masters' as const] : []), 'branches', ...(business.description ? ['about' as const] : [])];

    const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const y = event.nativeEvent.contentOffset.y;
        const pastIdentity = identityBottom.current > 0 && y > identityBottom.current;
        if (pastIdentity !== titleVisible.current) {
            titleVisible.current = pastIdentity;
            onTitleVisible?.(pastIdentity);
        }
        let current: SalonTabKey = tabs[0];
        for (const key of tabs) {
            const at = sectionY.current[key];
            if (at !== undefined && at - tabsHeight.current - 1 <= y) current = key;
        }
        if (current !== activeTab) setActiveTab(current);
    };

    const scrollToSection = (key: SalonTabKey) => {
        const at = sectionY.current[key];
        setActiveTab(key);
        if (at === undefined) return;
        scrollRef.current?.scrollTo({ y: Math.max(0, at - tabsHeight.current), animated: !reduceMotion });
    };
    /** On the scroll area's own child: a section inside it always measures y = 0, and every tab led to the top. */
    const blockLayout = (key: string) => (event: LayoutChangeEvent) => {
        if (tabs.includes(key as SalonTabKey)) sectionY.current[key as SalonTabKey] = event.nativeEvent.layout.y;
    };

    const toggleService = (id: string) =>
        setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

    const chooseBranch = (next: string) => {
        setSelected((current) => mapSelectionToBranch(current, data.services, next));
        if (staffId && !staff.some((person) => person.id === staffId && person.branch_id === next)) setStaffId(null);
        setBranchId(next);
    };

    const pickMaster = (id: string) => {
        if (id === staffId) {
            setStaffId(null);
            return;
        }
        setStaffId(id);
        setSelected((current) => selectionForMaster(current, rules, id));
        scrollToSection('services');
    };

    // A salon nobody can book yet (package 3, as the website): a calm «getting ready» state.
    if (data.bookable === false) {
        const hasContacts = Boolean(contacts.phone || contacts.whatsapp || contacts.email || contacts.website);
        return (
            <Screen testID="business-page-not-ready" refreshing={refreshing} onRefresh={onRefresh} gap={24}>
                <SalonIdentity business={business} opening={null} />
                <EmptyState icon="time-outline" title={t('discovery.business.notReady.title')} message={t('discovery.business.notReady.description')} />
                {hasContacts ? (
                    <View style={styles.section} testID="business-not-ready-contacts">
                        <Text style={styles.sectionTitle}>{t('discovery.business.notReady.contactsHint')}</Text>
                        <ContactActions contacts={contacts} />
                    </View>
                ) : null}
            </Screen>
        );
    }

    // Salon-wide ways to reach it besides the branch «Позвонить»: WhatsApp, e-mail, website.
    const extraContacts = { ...contacts, phone: hasBranches ? null : contacts.phone };
    const hasExtraContacts = Boolean(extraContacts.phone || extraContacts.whatsapp || extraContacts.email || extraContacts.website);
    const scope = chosen.length > 0 ? t('discovery.salon.panel.forServices') : masterName ?? t('discovery.salon.panel.allMasters');

    // The page as blocks, so the anchor tabs can be a sticky child of the scroll view.
    const blocks: { key: string; node: ReactNode; sticky?: boolean }[] = [];
    blocks.push({
        key: 'identity',
        node: (
            <View
                style={styles.blockTight}
                onLayout={(event) => {
                    identityBottom.current = event.nativeEvent.layout.y + event.nativeEvent.layout.height;
                }}
            >
                <SalonIdentity
                    business={business}
                    opening={opening}
                    closed={closedToday ? closedDayText(closedToday, today, today, locale, t) : null}
                    onHours={hasBranches ? () => scrollToSection('branches') : undefined}
                    action={<BusinessFavoriteButton name={business.name} branches={branches} />}
                />
            </View>
        ),
    });

    if (!hasBranches) {
        blocks.push({ key: 'no-branches', node: <View style={styles.block}><Text style={styles.notice}>{t('discovery.business.noBranches')}</Text></View> });
    } else {
        if (branches.length > 1 && branchId) {
            blocks.push({ key: 'branch', node: <View style={styles.blockTight}><BranchSwitch branches={branches} value={branchId} onChange={chooseBranch} /></View> });
        }
        // Nothing to book here (no services at the branch or for the master): the services block says so,
        // and neither «мест нет» nor «Выберите услуги» stands above it.
        if (listed.length > 0 || salonSide || masterLoading) blocks.push({
            key: 'panel',
            node: (
                <View style={styles.block}>
                    <AvailabilityPanel
                        day={panelDay}
                        today={today}
                        scope={scope}
                        query={panelInput ? panel : { isLoading: true, isError: false }}
                        onRetry={() => void panel.refetch()}
                        onPickDay={setPanelDay}
                        animate={animateStrip}
                    />
                    {chosen.length === 0 ? <Text style={styles.panelHint}>{t('discovery.salon.panel.pickHint')}</Text> : null}
                </View>
            ),
        });
        if (promotions.length > 0) {
            // P17: the home/map flag can lead to a branch without its own promotion; then say where they are.
            const line = branchPromotions.length > 0
                ? promotionLine(branchPromotions[0], t)
                : t('discovery.business.otherBranchPromotions');
            blocks.push({
                key: 'promo',
                node: (
                    <View style={styles.blockTight}>
                        <PromotionLine title={line} more={promotions.length > 1 || branchPromotions.length === 0} onOpen={onOpenPromotions} />
                    </View>
                ),
            });
        }
        // «Записаться в чате» (AI v3): renders nothing unless the salon turned it on; the normal flow is untouched.
        const chat = { key: 'chat', node: <ClientBookingChat slug={business.slug} ask={params.ask} openStaffChat={params.chat === 'staff'} style={styles.block} /> };
        if (!chatBelow) blocks.push(chat);
        blocks.push({
            key: 'tabs',
            sticky: true,
            node: (
                <View onLayout={(event) => { tabsHeight.current = event.nativeEvent.layout.height; }}>
                    <AnchorTabs tabs={tabs} active={activeTab} onPress={scrollToSection} />
                </View>
            ),
        });
        blocks.push({
            key: 'services',
            node: (
                <View style={styles.section} testID="business-services">
                    <Text style={styles.sectionTitle} accessibilityRole="header">{t('discovery.business.services')}</Text>
                    {showAudienceSwitch ? <AudienceSwitch testID="business-audience" compact /> : null}
                    {salonSide ? <AudienceSalonHint side={salonSide} /> : listed.length > 0 || masterName ? (
                        <ServicePicker
                            groups={groups}
                            selectedIds={chosen}
                            blockedIds={blocked}
                            onToggle={toggleService}
                            master={masterName}
                            onClearMaster={() => setStaffId(null)}
                        />
                    ) : null}
                    {masterLoading ? <SkeletonList rows={3} avatar={false} testID="business-services-loading" /> : null}
                    {listed.length === 0 && !salonSide && !masterLoading ? (
                        <Text style={styles.notice} testID="business-services-empty">
                            {t(masterName ? 'discovery.salon.masterNoServices' : 'discovery.salon.noServices')}
                        </Text>
                    ) : null}
                </View>
            ),
        });
        if (chatBelow) blocks.push(chat);
        if (onJoinQueue) {
            blocks.push({ key: 'queue', node: <View style={styles.block}><WalkInQueueEntry bizId={business.id} branchId={branchId} onJoin={onJoinQueue} /></View> });
        }
        if (branchStaff.length > 0) {
            blocks.push({
                key: 'masters',
                node: (
                    <View style={styles.section} testID="business-staff">
                        <Text style={styles.sectionTitle} accessibilityRole="header">{t('discovery.business.masters')}</Text>
                        <MasterCards staff={branchStaff} selectedId={staffId} rankingBadges={rankingBadges} onPick={pickMaster} />
                    </View>
                ),
            });
        }
        blocks.push({
            key: 'branches',
            node: (
                <View style={styles.section} testID="business-branches">
                    <Text style={styles.sectionTitle} accessibilityRole="header">{t('discovery.business.branches')}</Text>
                    {branches.map((item) => (
                        <BranchRow
                            key={item.id}
                            business={business}
                            branch={item}
                            hours={hours.data?.[item.id] ?? null}
                            today={salonNow?.day ?? today}
                            onOpenMap={onOpenMap}
                        />
                    ))}
                </View>
            ),
        });
    }

    if (business.description) {
        blocks.push({
            key: 'about',
            node: (
                <View style={styles.section} testID="business-about">
                    <Text style={styles.sectionTitle} accessibilityRole="header">{t('discovery.salon.tab.about')}</Text>
                    <AboutText text={business.description} />
                </View>
            ),
        });
    }
    if (hasExtraContacts) {
        blocks.push({
            key: 'contacts',
            node: (
                <View style={styles.section} testID="business-contacts">
                    <Text style={styles.sectionTitle} accessibilityRole="header">{t('discovery.business.contacts')}</Text>
                    <ContactActions contacts={extraContacts} />
                </View>
            ),
        });
    }

    const stickyIndex = blocks.findIndex((block) => block.sticky);

    return (
        <View style={styles.page} testID="business-page">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                ref={scrollRef}
                style={styles.scroll}
                contentContainerStyle={styles.content}
                stickyHeaderIndices={stickyIndex >= 0 ? [stickyIndex] : undefined}
                onScroll={onScroll}
                scrollEventThrottle={32}
                testID="business-scroll"
                refreshControl={onRefresh ? (
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => {
                            onRefresh();
                            void panel.refetch();
                            void openingAnswer.refetch();
                            void hours.refetch();
                        }}
                        tintColor={colors.accent.fill}
                        colors={[colors.accent.fill]}
                        progressBackgroundColor={colors.surface.card}
                    />
                ) : undefined}
            >
                {blocks.map((block) => <View key={block.key} onLayout={blockLayout(block.key)}>{block.node}</View>)}
            </ScrollView>
            {selectedServices.length > 0 && branchId ? (
                <SummaryBar
                    title={summaryTitle(selectedServices, t)}
                    subtitle={selectedServices.map((item) => getServiceName(item, locale)).join(', ')}
                    actionLabel={t('discovery.salon.chooseTime')}
                    accessibilityLabel={t('discovery.salon.summary')}
                    onAction={() => onChooseTime({
                        branch: branchId,
                        service: chosen,
                        ...(staffId ? { staff: staffId } : {}),
                        day: panelDay,
                    })}
                    testID="business-summary"
                />
            ) : null}
        </View>
    );
}
