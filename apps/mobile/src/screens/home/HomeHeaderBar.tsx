import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Pressable, Text, View } from 'react-native';

import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import Logo from '../../components/Logo';
import { useLanguage } from '../../i18n';
import { useNavigationSession } from '../../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../../navigation/types';

import { styles } from './homeScreenStyles';

/** The Home tab's header title: the Kezek wordmark (no «Главная», no «CRM СИСТЕМА» tagline). */
export function HomeHeaderTitle() {
    return <Logo variant="wordmark" height={24} />;
}

/**
 * The right of the Home header, the first screen everyone sees: the language, and «Войти» while
 * signed out.
 */
export function HomeHeaderActions() {
    const { hasSession } = useNavigationSession();
    return (
        <View style={styles.headerActions}>
            <LanguageSwitcher />
            {hasSession ? null : <HomeHeaderSignIn />}
        </View>
    );
}

/** «Войти», only while signed out. */
export function HomeHeaderSignIn() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <Pressable
            onPress={() => navigation.navigate('Auth', { screen: 'SignIn' })}
            accessibilityRole="button"
            accessibilityLabel={t('discovery.home.signIn')}
            accessibilityHint={t('discovery.signIn.buttonHint')}
            style={({ pressed }) => [styles.headerSignIn, pressed ? styles.pressed : null]}
            testID="home-header-sign-in"
        >
            <Text style={styles.headerSignInText} numberOfLines={1} maxFontSizeMultiplier={1.2}>{t('discovery.home.signIn')}</Text>
        </Pressable>
    );
}
