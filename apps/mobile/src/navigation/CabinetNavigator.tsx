import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { screenErrorLayout } from '../components/ScreenErrorBoundary';
import { useLanguage } from '../i18n';
import CabinetScreen from '../screens/CabinetScreen';
import ProfileScreen from '../screens/ProfileScreen';
import type { CabinetStackParamList } from './types';
import {
    cabinetStackScreenOptions,
    createNavigationHeaderTitle,
} from './mainNavigatorConfig';
import { withSessionGate } from './SessionGate';

const CabinetStack = createNativeStackNavigator<CabinetStackParamList>();

// The Cabinet tab is there signed out too: it shows the sign-in entry instead of the account (C1).
const GuardedCabinetScreen = withSessionGate(CabinetScreen, 'cabinet');
const GuardedProfileScreen = withSessionGate(ProfileScreen, 'profile');

export function CabinetNavigator() {
    const { t } = useLanguage();

    return (
        <CabinetStack.Navigator screenOptions={cabinetStackScreenOptions} screenLayout={screenErrorLayout}>
            <CabinetStack.Screen
                name="CabinetMain"
                component={GuardedCabinetScreen}
                options={{
                    // Client design §4.6: the screen is «Мои записи»; the tab label stays «Кабинет».
                    title: t('cabinet.bookings.title'),
                    headerTitle: createNavigationHeaderTitle(t('cabinet.bookings.title')),
                }}
            />
            <CabinetStack.Screen
                name="Profile"
                component={GuardedProfileScreen}
                options={{
                    title: t('nav.profile'),
                    headerTitle: createNavigationHeaderTitle(t('nav.profile')),
                }}
            />
        </CabinetStack.Navigator>
    );
}
