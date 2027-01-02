import { useCallback, useRef, useState } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import KeyboardArea from '../../components/ui/KeyboardArea';
import Button from '../../components/ui/Button';
import ErrorState from '../../components/ui/ErrorState';
import Screen from '../../components/ui/Screen';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { useToast } from '../../contexts/ToastContext';
import { useRereadOnReturn } from '../../hooks/useRereadOnReturn';
import { webPageUrl } from '../../lib/webLinks';
import { useLanguage } from '../../i18n';
import { useNavigationSession } from '../../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../../navigation/types';
import { fetchBusinessApplicationDefaults, fetchMyBusinessApplication } from './applicationApi';
import { BusinessApplicationForm } from './BusinessApplicationForm';
import { BusinessApplicationStatus } from './BusinessApplicationStatus';
import type { MyBusinessApplication } from './applicationModel';
import { applyStyles as styles } from './applyStyles';

const MY_APPLICATION = ['my-business-application'];

/** The website's /business/apply: connect a new business to Kelchi (an application to the administrator). */
export default function BusinessApplyScreen() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { hasSession } = useNavigationSession();
    const { showToast } = useToast();
    const [reapplying, setReapplying] = useState(false);
    const [justSent, setJustSent] = useState(false);
    const [openingWorkspace, setOpeningWorkspace] = useState(false);
    const scrollRef = useRef<ScrollView>(null);
    const queryClient = useQueryClient();

    const defaultsQuery = useQuery({
        queryKey: ['business-application-defaults'],
        queryFn: fetchBusinessApplicationDefaults,
        enabled: hasSession,
    });
    const statusQuery = useQuery({ queryKey: MY_APPLICATION, queryFn: fetchMyBusinessApplication, enabled: hasSession });
    const application = statusQuery.data ?? null;
    // The decision is made elsewhere, and Telegram is connected on another screen.
    const { refetch: rereadStatus } = statusQuery;
    const { refetch: rereadDefaults } = defaultsQuery;
    useRereadOnReturn(application?.status === 'pending', useCallback(() => Promise.all([rereadStatus(), rereadDefaults()]), [rereadStatus, rereadDefaults]));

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

    // «Для бизнеса» of the website: what Kelchi gives, how it looks, the price and a contact.
    const about = (
        <Button
            title={t('parity.apply.page.about')}
            variant="ghost"
            size="sm"
            onPress={() => { Linking.openURL(webPageUrl('/business')).catch(() => showToast(t('auth.signIn.legalOpenError'), 'error')); }}
            testID="business-apply-about"
        />
    );

    if (!hasSession) {
        return (
            <Screen testID="business-apply-screen">
                <Text style={styles.description}>{t('parity.apply.page.guestDescription')}</Text>
                {/* This screen stays under the sign-in: the person is back on the form afterwards. */}
                <Button title={t('parity.apply.gate.signIn')} onPress={() => navigation.navigate('Auth', { screen: 'SignIn' })} fullWidth testID="business-apply-sign-in" />
                {about}
            </Screen>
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

    if (!defaultsQuery.data || statusQuery.data === undefined) {
        return (
            <Screen>
                <ErrorState
                    title={statusQuery.data === undefined ? t('parity.apply.status.loadError') : t('parity.apply.loadError')}
                    retryLabel={t('parity.apply.status.retry')}
                    onRetry={() => {
                        if (!defaultsQuery.data) void defaultsQuery.refetch();
                        if (statusQuery.data === undefined) void statusQuery.refetch();
                    }}
                />
            </Screen>
        );
    }

    if (application && !(application.status !== 'pending' && reapplying)) {
        return (
            <Screen testID="business-apply-screen">
                <BusinessApplicationStatus
                    application={application}
                    categories={defaultsQuery.data.categories}
                    justSent={justSent}
                    telegramReady={defaultsQuery.data.telegram_ready}
                    onConnectTelegram={() => navigation.popTo('Main', { screen: 'Cabinet', params: { screen: 'Profile' } })}
                    onOpenWorkspace={() => void openWorkspace()}
                    openingWorkspace={openingWorkspace}
                    onReapply={() => setReapplying(true)}
                />
            </Screen>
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
                <Text style={styles.description}>{t('parity.apply.page.authenticatedDescription')}</Text>
                <BusinessApplicationForm
                    defaults={defaultsQuery.data}
                    previous={application?.status === 'rejected' ? application : null}
                    onFixAbove={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
                    onSent={(sent) => {
                        setReapplying(false);
                        setJustSent(true);
                        // The new application is under review: the screen says so at once instead of asking the server again.
                        queryClient.setQueryData<MyBusinessApplication>(MY_APPLICATION, {
                            id: sent.id ?? '',
                            status: 'pending',
                            created_at: new Date().toISOString(),
                            reviewed_at: null,
                            business_name: sent.business_name,
                            category: sent.category,
                            rejection_reason: null,
                            business: null,
                        });
                    }}
                />
                <View>
                    <Text style={[styles.hint, styles.center]}>{t('parity.apply.existing.prefix')}</Text>
                    <Button title={t('parity.apply.existing.link')} onPress={() => navigation.navigate('RoleApplication', { mode: 'owner' })} variant="ghost" size="sm" />
                    {about}
                </View>
            </ScrollView>
        </KeyboardArea>
    );
}
