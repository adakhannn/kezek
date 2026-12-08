import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CLIENT_AUDIENCES, type ClientAudience } from '@shared-client/audience';

import { AudienceCatalogBar } from '../../components/AudienceControls';
import OfflineBanner from '../../components/ui/OfflineBanner';
import { RadioRow } from '../../components/ui/SelectionRow';
import Sheet from '../../components/ui/Sheet';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { useLanguage, type MobileI18nKey } from '../../i18n';

const AUDIENCE_KEYS: Record<ClientAudience, MobileI18nKey> = {
    women: 'audience.option.women',
    men: 'audience.option.men',
};

type HeaderProps = {
    showOfflineBanner: boolean;
};

/**
 * The top of Home (direction C §5.1): the offline banner when needed, then «Что сделаем?» with the
 * audience as a small ghost dropdown «Женщинам ▾» on its right. Until the client picks a side the
 * existing first-visit card «Кому подбираем салоны?» sits under the question instead of the dropdown.
 */
export function HomeScreenHeader({ showOfflineBanner }: HeaderProps) {
    const { t } = useLanguage();
    const { audience, saveFailed } = useAudience();

    return (
        <View style={styles.block}>
            {showOfflineBanner ? <OfflineBanner compact style={{ marginBottom: 0 }} /> : null}
            <View style={styles.questionRow}>
                <Text testID="home-hero-title" style={styles.question} accessibilityRole="header">
                    {t('discovery.home.question')}
                </Text>
                {audience ? <AudienceDropdown audience={audience} /> : null}
            </View>
            {audience ? null : <AudienceCatalogBar />}
            {audience && saveFailed ? (
                <Text style={styles.error} accessibilityRole="alert" testID="audience-save-error">{t('audience.saveError')}</Text>
            ) : null}
        </View>
    );
}

/** «Женщинам ▾»: 36 visual, 44 touch; opens a sheet with the two sides. */
function AudienceDropdown({ audience }: { audience: ClientAudience }) {
    const { t } = useLanguage();
    const { choose } = useAudience();
    const [open, setOpen] = useState(false);
    const value = t(AUDIENCE_KEYS[audience]);

    return (
        <>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={t('discovery.home.audienceButton', { value })}
                hitSlop={{ top: 4, bottom: 4 }}
                style={({ pressed }) => [styles.dropdown, pressed ? styles.pressed : null]}
                testID="home-audience"
            >
                <Text style={styles.dropdownText} numberOfLines={1}>{value}</Text>
                <Ionicons name="chevron-down" size={16} color={colors.text.secondary} />
            </Pressable>
            <Sheet visible={open} onClose={() => setOpen(false)} title={t('audience.switch.label')} testID="home-audience-sheet">
                <View accessibilityRole="radiogroup" style={styles.options}>
                    {CLIENT_AUDIENCES.map((key) => (
                        <RadioRow
                            key={key}
                            label={t(AUDIENCE_KEYS[key])}
                            selected={key === audience}
                            onSelect={() => {
                                choose(key);
                                setOpen(false);
                            }}
                            testID={`home-audience-${key}`}
                        />
                    ))}
                </View>
            </Sheet>
        </>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.md },
    questionRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.md },
    question: { ...typeScale.display, color: colors.text.primary, flex: 1 },
    dropdown: {
        minHeight: 36,
        minWidth: MIN_TOUCH_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.sm,
        borderRadius: radii.chip,
    },
    dropdownText: { ...typeScale.callout, color: colors.text.primary },
    pressed: { backgroundColor: colors.fill.pressed },
    options: { paddingBottom: space.lg },
    error: { ...typeScale.caption, color: colors.tone.danger.fg },
});
