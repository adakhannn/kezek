import { useEffect, type ComponentType } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import ErrorState from '../components/ui/ErrorState';
import LoadingSpinner from '../components/ui/LoadingSpinner';
import { useUserRole } from '../hooks/useUserRole';
import { useLanguage } from '../i18n';
import type { RootStackParamList } from './types';

type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

export function withStaffRouteGuard(Screen: ComponentType) {
    function StaffRouteGuard() {
        const navigation = useNavigation<RootNavigation>();
        const { isStaff, isLoading, loadError, refetch } = useUserRole();
        const { t } = useLanguage();

        useEffect(() => {
            // Only the server says that the account is not a master; a failed read does not (audit M8).
            if (!isLoading && !isStaff && !loadError) {
                navigation.replace('Main', { screen: 'Home' });
            }
        }, [isLoading, isStaff, loadError, navigation]);

        if (isStaff) return <Screen />;

        if (loadError && !isLoading) {
            return (
                <ErrorState
                    title={t('nav.rolesError')}
                    onRetry={() => { void refetch(); }}
                    style={{ flex: 1, justifyContent: 'center' }}
                    testID="staff-guard-error"
                />
            );
        }

        return <LoadingSpinner message={t('nav.checkingAccess')} />;
    }

    StaffRouteGuard.displayName = `StaffRouteGuard(${Screen.displayName || Screen.name || 'Screen'})`;
    return StaffRouteGuard;
}
