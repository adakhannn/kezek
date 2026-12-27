import { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import type { HomeRow } from '@shared-client/homePlates';

import MotionPressable from '../components/ui/MotionPressable';
import { colors } from '../constants/colors';
import { layout, space, typeScale } from '../constants/theme';
import { useUserRole } from '../hooks/useUserRole';
import { useLanguage } from '../i18n';
import { useNavigationSession } from '../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../navigation/types';

import { AudienceSheet } from './home/AudienceSheet';
import { FailedPlate, NobodyPlate } from './home/BoardMessages';
import { CallPlate, InviteSign } from './home/BusinessPlates';
import { DaySign } from './home/DaySign';
import { Hanging } from './home/Hanging';
import { HomeFront } from './home/HomeFront';
import { HomeVisitCard } from './home/HomeVisitCard';
import { HowItWorks } from './home/HowItWorks';
import { PlateSkeleton, SalonPlate } from './home/SalonPlate';
import { HOME, messageStyles } from './home/homeScreenStyles';
import { useHome, type HomePlate } from './home/useHome';

type RootNavigation = {
    navigate: (screen: keyof RootStackParamList, params?: RootStackParamList[keyof RootStackParamList]) => void;
};

const WAITING_PLATES = [0, 1, 2, 3, 4, 5];

/**
 * Home «Живые таблички» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1), the website's home page in the app: the violet front with the
 * search, the amber day sign on its edge, and every place as a plate on two ropes with its nearest free time. The client's own visit hangs
 * first. Everything works signed out (C1); a booking needs an account.
 */
export default function HomeScreen() {
    const navigation = useNavigation() as unknown as RootNavigation;
    const { t } = useLanguage();
    const { hasSession } = useNavigationSession();
    const { isBusinessManager, isStaff, isLoading: rolesLoading } = useUserRole();
    const reduceMotion = useReducedMotion();
    const list = useRef<FlatList<HomePlate> | null>(null);
    const [sidesOpen, setSidesOpen] = useState(false);
    const home = useHome();
    const { shownDay, today, queues, dimmed, chooseAudience, chooseKind, search } = home;

    // The page of the place opens on the branch and the day of the time the plate names.
    const openPlace = useCallback(({ salon, branch, time }: HomeRow) => {
        navigation.navigate('Business', {
            slug: salon.slug,
            previewName: salon.name,
            ...(branch ? { branch: branch.id } : {}),
            day: time.kind === 'nearest' ? time.day : shownDay,
        });
    }, [navigation, shownDay]);

    /** Without the filters, the side among them. */
    const widen = (words: string) => {
        if (home.audience) chooseAudience(null);
        chooseKind(null);
        search(words);
    };

    // Between the field and the keyboard the answers are seen.
    const bringSearchUp = (y: number) => list.current?.scrollToOffset({ offset: Math.max(0, y - space.md), animated: !reduceMotion });

    const renderPlate = useCallback(({ item: { row, loading } }: { item: HomePlate }) => (
        <Hanging dimmed={dimmed}>
            <SalonPlate row={row} day={shownDay} today={today} queueOpen={queues.has(row.salon.id)} loading={loading} onOpen={openPlace} />
        </Hanging>
    ), [dimmed, openPlace, queues, shownDay, today]);

    const header = (
        <View>
            <HomeFront
                q={home.q}
                kind={home.kind}
                kinds={home.kinds}
                audience={home.audience}
                audienceFailed={home.audienceFailed}
                isOffline={home.isOffline}
                visit={home.visit ? (
                    <HomeVisitCard
                        visit={home.visit}
                        now={home.now}
                        onOpenBooking={(id) => navigation.navigate('BookingDetails', { id })}
                        onOpenQueue={(entryId) => navigation.navigate('MyQueue', { entryId })}
                    />
                ) : null}
                onSearch={search}
                onKind={chooseKind}
                onAudience={() => setSidesOpen(true)}
                onMap={() => navigation.navigate('Map')}
                onSearchFocus={bringSearchUp}
            />
            <DaySign value={home.day} today={today} onChange={home.chooseDay} />
            {home.note ? (
                <Hanging dimmed={dimmed}>
                    <View style={messageStyles.note} testID="home-note">
                        <Text style={messageStyles.noteText} accessibilityLiveRegion="polite">{t(`home.note.${home.note}`)}</Text>
                    </View>
                </Hanging>
            ) : null}
        </View>
    );

    const empty = home.waiting ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel={t('home.board.loading')} testID="home-loading">
            {WAITING_PLATES.map((index) => <Hanging key={index}><PlateSkeleton /></Hanging>)}
        </View>
    ) : (
        <Hanging dimmed={dimmed}>
            {home.failed ? <FailedPlate busy={home.busy} onRetry={home.retry} /> : (
                <NobodyPlate
                    filters={home.filters}
                    kinds={home.kinds ?? []}
                    onShowAll={() => widen('')}
                    onEverywhere={() => widen(home.filters.q)}
                    onOpenPlace={(place, ask) => navigation.navigate('Business', { slug: place.slug, previewName: place.name, ask })}
                />
            )}
        </Hanging>
    );

    const footer = (
        <>
            {home.hasMore ? (
                <Hanging>
                    <MotionPressable scale="subtle" onPress={home.showMore} disabled={home.moreBusy} style={styles.more} testID="home-more">
                        <Text style={styles.moreText}>{t('home.plates.more')}</Text>
                        <Text style={styles.moreCount}>{t('home.plates.count', { shown: home.plates.length, total: home.total })}</Text>
                    </MotionPressable>
                    {home.moreFailed ? (
                        <Text style={styles.moreFailed} accessibilityLiveRegion="polite" testID="home-more-failed">{t('home.failed.text')}</Text>
                    ) : null}
                </Hanging>
            ) : null}
            {home.waiting ? null : <Hanging><CallPlate /></Hanging>}
            {!home.waiting && (!hasSession || (!rolesLoading && !isBusinessManager && !isStaff)) ? (
                <Hanging><InviteSign free={home.facts.free} onConnect={() => navigation.navigate('BusinessApply')} /></Hanging>
            ) : null}
            <HowItWorks queueExists={home.facts.queueExists} />
        </>
    );

    return (
        <View style={styles.screen}>
            <FlatList<HomePlate>
                ref={list}
                style={styles.screen}
                contentContainerStyle={styles.content}
                data={home.plates}
                keyExtractor={({ row }) => row.salon.id}
                renderItem={renderPlate}
                ListHeaderComponent={header}
                ListEmptyComponent={empty}
                ListFooterComponent={footer}
                initialNumToRender={8}
                maxToRenderPerBatch={8}
                windowSize={7}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                refreshControl={
                    <RefreshControl
                        refreshing={home.refreshing}
                        onRefresh={() => void home.refresh()}
                        tintColor={colors.home.onFront}
                        colors={[colors.accent.fill]}
                        progressBackgroundColor={colors.surface.card}
                    />
                }
                testID="home-list"
            />
            <AudienceSheet visible={sidesOpen} audience={home.audience} onClose={() => setSidesOpen(false)} onChoose={chooseAudience} />
        </View>
    );
}

const styles = StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.surface.page },
    content: { paddingBottom: layout.tabBarClearance },
    more: {
        minHeight: HOME.timeHeight,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        columnGap: 10,
        paddingHorizontal: layout.gutter,
        borderRadius: HOME.plateRadius,
        backgroundColor: colors.surface.card,
    },
    moreText: { ...typeScale.bodyStrong, color: colors.text.primary },
    moreCount: { ...typeScale.caption, color: colors.text.secondary },
    moreFailed: { ...typeScale.caption, marginTop: space.sm, color: colors.text.secondary, textAlign: 'center' },
});
