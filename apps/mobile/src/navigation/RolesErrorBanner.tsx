import { StyleSheet, View } from 'react-native';

import Button from '../components/ui/Button';
import FeedbackBanner from '../components/ui/FeedbackBanner';
import { colors } from '../constants/colors';
import { space } from '../constants/theme';
import { useUserRole } from '../hooks/useUserRole';
import { useLanguage } from '../i18n';
import { TAB_BAR_SPACE } from './mainNavigatorConfig';
import { useNavigationSession } from './NavigationSessionContext';

/**
 * Whether the account has the Business and Work tabs is unknown: the read failed and this phone has
 * no earlier answer (audit M8). Said with a retry, so the owner is not left without their tab silently.
 */
export function RolesErrorBanner() {
    const { t } = useLanguage();
    const { hasSession } = useNavigationSession();
    const { loadError, isLoading, isRefetching, refetch } = useUserRole();

    if (!hasSession || !loadError || isLoading) return null;

    return (
        <View style={styles.wrap} testID="roles-error">
            <FeedbackBanner
                variant="warning"
                compact
                title={t('nav.rolesError')}
                message={t('nav.rolesErrorHint')}
                action={
                    <Button
                        title={t('staff.retry')}
                        size="sm"
                        variant="outline"
                        loading={isRefetching}
                        onPress={() => { void refetch(); }}
                        testID="roles-error-retry"
                    />
                }
            />
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        paddingHorizontal: space.lg,
        paddingTop: space.sm,
        paddingBottom: TAB_BAR_SPACE + space.sm,
        backgroundColor: colors.surface.page,
    },
});
