import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Pressable, Text } from 'react-native';

import Logo from '../../components/Logo';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';

import { styles } from './homeScreenStyles';

/** The Home tab's header title: the Kezek wordmark (no «Главная», no «CRM СИСТЕМА» tagline). */
export function HomeHeaderTitle() {
    return <Logo variant="wordmark" height={24} />;
}

/** «Войти» on the right of the Home header, only while signed out. */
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
            <Text style={styles.headerSignInText}>{t('discovery.home.signIn')}</Text>
        </Pressable>
    );
}
