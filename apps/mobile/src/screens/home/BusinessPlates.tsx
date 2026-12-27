import { useEffect, useState } from 'react';
import { Linking, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import MotionPressable from '../../components/ui/MotionPressable';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { webPageUrl } from '../../lib/webLinks';

import { SignButton } from './SignButton';
import { HOME, plateStyles } from './homeScreenStyles';

const RESULT_MS = 3_000;

/** «Позовите его»: the client sends the page for businesses to their own master by the phone's share sheet. */
export function CallPlate() {
    const { t } = useLanguage();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (!failed) return;
        const timer = setTimeout(() => setFailed(false), RESULT_MS);
        return () => clearTimeout(timer);
    }, [failed]);

    const send = () => {
        Share.share({ message: `${t('home.call.message')} ${webPageUrl('/business')}` }).catch(() => setFailed(true));
    };

    return (
        <MotionPressable
            scale="subtle"
            onPress={send}
            accessibilityRole="button"
            accessibilityLabel={[t('home.call.question'), t('home.call.title'), t('home.call.text')].join(' ')}
            style={plateStyles.plate}
            testID="home-call"
        >
            <View style={[plateStyles.picture, styles.callPicture]}>
                <Ionicons name="person-outline" size={22} color={colors.home.signDeep} />
            </View>
            <View style={plateStyles.about}>
                <Text style={plateStyles.small}>{t('home.call.question')}</Text>
                <Text style={plateStyles.name}>{t('home.call.title')}</Text>
                <Text style={plateStyles.small}>{t('home.call.text')}</Text>
            </View>
            <View style={[plateStyles.time, plateStyles.timeQuiet]}>
                {failed ? <Text style={plateStyles.timeLone} accessibilityLiveRegion="polite">{t('home.call.failed')}</Text> : (
                    <>
                        <Ionicons name="share-social-outline" size={18} color={colors.text.primary} />
                        <Text style={[plateStyles.timeWord, plateStyles.quietText]}>{t('home.call.send')}</Text>
                    </>
                )}
            </View>
        </MotionPressable>
    );
}

/** The place for one more sign: the invitation for who takes clients. Not shown to those who have a workspace already. */
export function InviteSign({ free, onConnect }: { /** The tariffs have not started. */ free: boolean; onConnect: () => void }) {
    const { t } = useLanguage();
    return (
        <View style={styles.invite} testID="home-invite">
            <Text style={styles.inviteTitle} accessibilityRole="header">{t('home.invite.title')}</Text>
            <Text style={styles.inviteText}>{[t('home.invite.text'), free ? t('home.invite.free') : null].filter(Boolean).join(' ')}</Text>
            <View style={styles.inviteActions}>
                <SignButton title={t('home.invite.connect')} look="solid" onPress={onConnect} testID="home-invite-connect" />
                <SignButton
                    title={t('home.invite.more')}
                    look="plain"
                    link
                    onPress={() => { Linking.openURL(webPageUrl('/business')).catch(() => undefined); }}
                    testID="home-invite-more"
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    callPicture: { backgroundColor: colors.home.sign },
    invite: { padding: space.xl, borderRadius: HOME.plateRadius, backgroundColor: colors.home.sign },
    inviteTitle: { ...typeScale.time, lineHeight: 25, fontVariant: undefined, color: colors.home.onSign },
    inviteText: { ...typeScale.body, marginTop: 5, color: colors.home.onSign },
    inviteActions: { gap: space.xs, marginTop: 14 },
});
