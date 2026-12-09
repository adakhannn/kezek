import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ReturnReminderOpenView, ReturnReminderOptedOut, ReturnReminderOptOutScope } from '@shared-client/returnReminders';
import { formatVisitDate } from '@shared-client/visitFormat';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Screen from '../../components/ui/Screen';
import Sheet from '../../components/ui/Sheet';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { formatStaffName } from '../../utils/i18n';
import { openRebook } from '../rebook/rebookApi';
import {
    returnPeriodText,
    returnRebookTarget,
    returnReminderApi,
    returnReminderKeys,
    returnServiceName,
} from './returnReminderApi';

type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

/**
 * «Пора записаться снова?» from a return reminder push or the /rr/<token> link (return reminders CONTRACT
 * §5B), the same page as the website's /rr/<token>: the text of the reminder, the last visit date in the
 * salon's time zone, «Записаться» by the «Записаться снова» rule (slots / master step / salon page; none
 * when the salon takes no online bookings) and «Больше не напоминать» (this salon / every salon). Needs no
 * sign-in: the link is the permission. Reading the page writes nothing. `stop=1` opens the opt-out at once.
 */
export default function ReturnReminderScreen() {
    const route = useRoute<RouteProp<RootStackParamList, 'ReturnReminder'>>();
    const token = route.params?.token ?? '';
    const { t } = useLanguage();
    const query = useQuery({
        queryKey: returnReminderKeys.view(token),
        queryFn: () => returnReminderApi.view(token),
    });

    if (query.isLoading) {
        return (
            <Screen testID="return-reminder-loading">
                <SkeletonCard lines={4} />
            </Screen>
        );
    }
    if (query.error || !query.data) {
        return (
            <Screen>
                <ErrorState
                    title={t('returnReminders.page.loadError')}
                    onRetry={() => void query.refetch()}
                    testID="return-reminder-error"
                />
            </Screen>
        );
    }
    if (query.data.state !== 'open') return <InvalidLink />;
    return <ReturnReminderContent key={token} token={token} view={query.data} openStop={route.params?.stop === '1'} />;
}

function InvalidLink() {
    const { t } = useLanguage();
    const navigation = useNavigation<RootNavigation>();
    return (
        <Screen testID="return-reminder-invalid">
            <EmptyState
                icon="link-outline"
                title={t('returnReminders.page.invalid')}
                message={t('returnReminders.page.invalidHint')}
                action={(
                    <Button
                        title={t('returnReminders.page.toHome')}
                        onPress={() => navigation.navigate('Main', { screen: 'Home' })}
                        variant="outline"
                    />
                )}
            />
        </Screen>
    );
}

function ReturnReminderContent({ token, view, openStop }: { token: string; view: ReturnReminderOpenView; openStop: boolean }) {
    const { t, locale } = useLanguage();
    const navigation = useNavigation<RootNavigation>();
    const [optedOut, setOptedOut] = useState<ReturnReminderOptedOut>(view.optedOut);
    const [justStopped, setJustStopped] = useState(false);
    const [sheetOpen, setSheetOpen] = useState(openStop && view.optedOut !== 'all');
    const [invalid, setInvalid] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const optOut = useMutation({
        mutationFn: (scope: ReturnReminderOptOutScope) => returnReminderApi.optOut(token, scope),
        onSuccess: (state, scope) => {
            setSheetOpen(false);
            if (state !== 'opted_out') {
                setInvalid(true);
                return;
            }
            setOptedOut(scope);
            setJustStopped(true);
        },
        onError: () => setError(t('returnReminders.page.stopError')),
    });

    if (invalid) return <InvalidLink />;

    const service = returnServiceName(view.service, locale);
    const params = {
        service: service ?? '',
        master: formatStaffName(view.staffName, locale),
        business: view.businessName,
        period: returnPeriodText(t, view.elapsedDays),
    };
    const text = t(service ? 'returnReminders.page.text' : 'returnReminders.page.textNoService', params);
    const place = [view.businessName, view.branchName ? formatStaffName(view.branchName, locale) : null].filter(Boolean).join(' · ');
    const lastVisit = t('returnReminders.page.lastVisit', { date: formatVisitDate(view.lastVisitAt, locale, view.timeZone) });
    const target = returnRebookTarget(view);
    const choose = (scope: ReturnReminderOptOutScope) => {
        setError(null);
        optOut.mutate(scope);
    };

    return (
        <Screen testID="return-reminder-screen">
            <Card variant="plain" padding="md" style={styles.card}>
                <Text style={styles.place}>{place}</Text>
                <Text style={styles.title} accessibilityRole="header">{t('returnReminders.page.title')}</Text>
                <Text style={styles.text} testID="return-reminder-text">{text}</Text>
                <Text style={styles.place}>{lastVisit}</Text>
            </Card>

            {target ? (
                <Button
                    title={t('returnReminders.page.book')}
                    onPress={() => openRebook(navigation, target)}
                    size="lg"
                    fullWidth
                    testID="return-reminder-book"
                />
            ) : (
                <Text style={styles.hint} testID="return-reminder-no-online">{t('returnReminders.page.noOnline')}</Text>
            )}

            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}

            <View style={styles.stop} testID="return-reminder-stop-block">
                {optedOut === 'none' ? (
                    <Button
                        title={t('returnReminders.page.stop')}
                        onPress={() => setSheetOpen(true)}
                        variant="ghost"
                        size="sm"
                        testID="return-reminder-stop"
                    />
                ) : (
                    <Text style={styles.hint} accessibilityLiveRegion="polite" testID="return-reminder-stopped">
                        {justStopped
                            ? t('returnReminders.page.stopped')
                            : t(optedOut === 'all' ? 'returnReminders.page.stoppedAll' : 'returnReminders.page.stoppedBusiness')}
                    </Text>
                )}
                {optedOut === 'business' ? (
                    <Button
                        title={t('returnReminders.page.stopAll')}
                        onPress={() => choose('all')}
                        loading={optOut.isPending}
                        disabled={optOut.isPending}
                        variant="ghost"
                        size="sm"
                        testID="return-reminder-stop-all-now"
                    />
                ) : null}
            </View>

            <Sheet visible={sheetOpen} onClose={() => setSheetOpen(false)} title={t('returnReminders.page.stop')} testID="return-reminder-stop-sheet">
                <View style={styles.sheet}>
                    <Button
                        title={t('returnReminders.page.stopBusiness')}
                        onPress={() => choose('business')}
                        disabled={optOut.isPending}
                        variant="outline"
                        fullWidth
                        testID="return-reminder-stop-business"
                    />
                    <Button
                        title={t('returnReminders.page.stopAll')}
                        onPress={() => choose('all')}
                        disabled={optOut.isPending}
                        variant="outline"
                        fullWidth
                        testID="return-reminder-stop-all"
                    />
                </View>
            </Sheet>
        </Screen>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.xs },
    place: { ...typeScale.caption, color: colors.text.secondary },
    title: { ...typeScale.title, color: colors.text.primary },
    text: { ...typeScale.body, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    stop: { gap: space.xs, alignItems: 'flex-start', marginTop: space.md },
    sheet: { gap: space.sm },
});
