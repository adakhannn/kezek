import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CLIENT_AUDIENCES, type ClientAudience } from '@shared-client/audience';
import { audienceTintSide } from '@shared-client/audienceTint';

import { AudienceCatalogBar } from '../../components/AudienceControls';
import OfflineBanner from '../../components/ui/OfflineBanner';
import { RadioRow } from '../../components/ui/SelectionRow';
import Sheet from '../../components/ui/Sheet';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { useLanguage, type MobileI18nKey } from '../../i18n';

type AudienceChoice = ClientAudience | 'all';

const AUDIENCE_KEYS: Record<AudienceChoice, MobileI18nKey> = {
    women: 'audience.option.women',
    men: 'audience.option.men',
    all: 'audience.option.all',
};

/** As the website's AudienceMenu: the two sides and «Всем» (no filter). */
const AUDIENCE_CHOICES: AudienceChoice[] = [...CLIENT_AUDIENCES, 'all'];

type HeaderProps = {
    showOfflineBanner: boolean;
};

/**
 * The top of Home (direction C §5.1): the offline banner when needed, then «Что сделаем?» with the
 * audience as a small ghost dropdown «Женщинам ▾» on its right. Until the client answers once (a side
 * or «Всем») the first-visit card «Кому подбираем салоны?» sits under the question instead.
 */
export function HomeScreenHeader({ showOfflineBanner }: HeaderProps) {
    const { t } = useLanguage();
    const { audience, answered, ready, saveFailed } = useAudience();
    const tintSide = audienceTintSide(audience);

    return (
        <View style={styles.block}>
            {showOfflineBanner ? <OfflineBanner compact style={{ marginBottom: 0 }} /> : null}
            <View style={styles.questionRow}>
                {/* Behind the row and out of its layout: choosing a side moves nothing. */}
                {tintSide ? (
                    <View
                        pointerEvents="none"
                        style={[styles.tint, { backgroundColor: colors.audience[tintSide].tint }]}
                        testID="home-header-tint"
                    />
                ) : null}
                <Text testID="home-hero-title" style={styles.question} accessibilityRole="header">
                    {t('discovery.home.question')}
                </Text>
                {answered ? <AudienceDropdown choice={audience ?? 'all'} /> : null}
            </View>
            {/* Not before the stored answer is read: a returning client never sees the question flash. */}
            {answered || !ready ? null : <AudienceCatalogBar />}
            {answered && saveFailed ? (
                <Text style={styles.error} accessibilityRole="alert" testID="audience-save-error">{t('audience.saveError')}</Text>
            ) : null}
        </View>
    );
}

/** «Женщинам ▾»: 36 visual, 44 touch; opens a sheet with the two sides and «Всем». */
function AudienceDropdown({ choice }: { choice: AudienceChoice }) {
    const { t } = useLanguage();
    const { choose } = useAudience();
    const [open, setOpen] = useState(false);
    const value = t(AUDIENCE_KEYS[choice]);
    const tintSide = audienceTintSide(choice);

    return (
        <>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={t('discovery.home.audienceButton', { value })}
                hitSlop={{ top: 4, bottom: 4 }}
                style={({ pressed }) => [
                    styles.dropdown,
                    tintSide ? { backgroundColor: colors.surface.card, borderColor: colors.audience[tintSide].edge } : null,
                    pressed ? styles.pressed : null,
                ]}
                testID="home-audience"
            >
                <Text style={styles.dropdownText} numberOfLines={1}>{value}</Text>
                <Ionicons name="chevron-down" size={16} color={colors.text.secondary} />
            </Pressable>
            <Sheet visible={open} onClose={() => setOpen(false)} title={t('audience.switch.label')} testID="home-audience-sheet">
                <View accessibilityRole="radiogroup" style={styles.options}>
                    {AUDIENCE_CHOICES.map((key) => (
                        <RadioRow
                            key={key}
                            label={t(AUDIENCE_KEYS[key])}
                            selected={key === choice}
                            onSelect={() => {
                                choose(key === 'all' ? null : key);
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
    // 6 above and below the row's content, 8 to each side (the website's .kz-audience-header).
    tint: {
        position: 'absolute',
        top: space.md - 6,
        bottom: -6,
        left: -space.sm,
        right: -space.sm,
        borderRadius: radii.card,
    },
    question: { ...typeScale.display, color: colors.text.primary, flex: 1 },
    dropdown: {
        minHeight: 36,
        minWidth: MIN_TOUCH_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        // With the 1 dp border (transparent until a side is chosen) the text keeps its 8 dp.
        paddingHorizontal: space.sm - 1,
        borderRadius: radii.chip,
        borderWidth: 1,
        borderColor: 'transparent',
    },
    dropdownText: { ...typeScale.callout, color: colors.text.primary },
    pressed: { backgroundColor: colors.fill.pressed },
    options: { paddingBottom: space.lg },
    error: { ...typeScale.caption, color: colors.tone.danger.fg },
});
