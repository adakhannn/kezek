import React from 'react';
import { Text, View } from 'react-native';

import OfflineBanner from '../../components/ui/OfflineBanner';
import { useLanguage } from '../../i18n';

import { styles } from './homeScreenStyles';

type HeaderProps = {
    showOfflineBanner: boolean;
};

/**
 * The hero line under the wordmark header (client design §4.1): «Запишитесь в салон» and one
 * secondary line. No logo here (the header has it) and no «CRM» tagline.
 */
export function HomeScreenHeader({ showOfflineBanner }: HeaderProps) {
    const { t } = useLanguage();

    return (
        <>
            <View style={styles.hero}>
                <Text testID="home-hero-title" style={styles.heroTitle} accessibilityRole="header">
                    {t('discovery.home.title')}
                </Text>
                <Text style={styles.heroSubtitle}>{t('discovery.home.subtitle')}</Text>
            </View>

            {showOfflineBanner ? <OfflineBanner compact style={{ marginBottom: 0 }} /> : null}
        </>
    );
}
