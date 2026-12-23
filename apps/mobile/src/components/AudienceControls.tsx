import { StyleSheet, Text, View } from 'react-native';
import { CLIENT_AUDIENCES, otherAudience, type ClientAudience } from '@shared-client/audience';
import { audienceTintSide } from '@shared-client/audienceTint';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useAudience } from '../contexts/AudienceContext';
import { useLanguage, type MobileI18nKey } from '../i18n';
import SegmentedTabs from './SegmentedTabs';
import Button from './ui/Button';
import Card from './ui/Card';
import EmptyState from './ui/EmptyState';

/**
 * «Для кого» in the app (docs/AUDIENCE_SPLIT.md), as the website's AudienceControls: the switch
 * «Женщинам / Мужчинам», the first-visit card, the empty catalog and the hint of a salon for the
 * other side. The choice is a visibility filter, never a booking rule.
 */

const OPTION_KEYS: Record<ClientAudience, MobileI18nKey> = {
    women: 'audience.option.women',
    men: 'audience.option.men',
};

/** The two sides as segments; none is selected while the client has not chosen. */
export function AudienceSwitch({ testID = 'audience-switch', compact = false }: { testID?: string; compact?: boolean }) {
    const { t } = useLanguage();
    const { audience, choose, saveFailed } = useAudience();
    const tintSide = audienceTintSide(audience);
    return (
        <View accessibilityLabel={t('audience.switch.label')}>
            <SegmentedTabs
                tabs={CLIENT_AUDIENCES.map((key) => ({ key, label: t(OPTION_KEYS[key]) }))}
                value={audience}
                onChange={choose}
                scrollable={false}
                compact={compact}
                tint={tintSide ? colors.audience[tintSide] : null}
                testID={testID}
            />
            <SaveFailedNote failed={saveFailed} />
        </View>
    );
}

function SaveFailedNote({ failed }: { failed: boolean }) {
    const { t } = useLanguage();
    if (!failed) return null;
    return (
        <Text style={styles.error} accessibilityRole="alert" testID="audience-save-error">
            {t('audience.saveError')}
        </Text>
    );
}

/** The first-visit answers, as the website: a side, or «Всем» (null — no filter, not asked again). */
const PROMPT_CHOICES: { key: ClientAudience | 'all'; label: MobileI18nKey }[] = [
    ...CLIENT_AUDIENCES.map((key) => ({ key, label: OPTION_KEYS[key] })),
    { key: 'all', label: 'audience.option.all' },
];

/**
 * Above the catalog: the card «Кому подбираем салоны?» with «Женщинам / Мужчинам / Всем» until the
 * client answers once (the catalog shows everything meanwhile), then the switch.
 */
export function AudienceCatalogBar({ compact = false }: { compact?: boolean }) {
    const { t } = useLanguage();
    const { answered, choose, saveFailed } = useAudience();
    if (answered) return <AudienceSwitch compact={compact} />;
    return (
        <Card variant="plain" padding="md" style={styles.prompt} testID="audience-prompt">
            <Text style={styles.title} accessibilityRole="header">{t('audience.prompt.title')}</Text>
            <Text style={styles.text}>{t('audience.prompt.description')}</Text>
            <View style={styles.buttons}>
                {PROMPT_CHOICES.map(({ key, label }) => (
                    // MotionPressable styles its inner view: the wrapper shares the width.
                    <View key={key} style={styles.buttonCell}>
                        <Button
                            title={t(label)}
                            onPress={() => choose(key === 'all' ? null : key)}
                            variant="outline"
                            fullWidth
                            testID={`audience-prompt-${key}`}
                        />
                    </View>
                ))}
            </View>
            <SaveFailedNote failed={saveFailed} />
        </Card>
    );
}

/** «Для мужчин здесь пока ничего нет» with the ways out: the other side, or everything («Показать все»). */
export function AudienceEmptyState({ audience, compact }: { audience: ClientAudience; compact?: boolean }) {
    const { t } = useLanguage();
    const { choose } = useAudience();
    const other = otherAudience(audience);
    return (
        <View testID="audience-empty">
            <EmptyState
                icon="search"
                compact={compact}
                title={t(audience === 'women' ? 'audience.empty.women' : 'audience.empty.men')}
                action={(
                    <View style={styles.emptyActions}>
                        <Button
                            title={t(other === 'women' ? 'audience.empty.showWomen' : 'audience.empty.showMen')}
                            onPress={() => choose(other)}
                            variant="outline"
                            fullWidth
                            testID={`audience-empty-show-${other}`}
                        />
                        <Button title={t('audience.empty.showAll')} onPress={() => choose(null)} variant="ghost" fullWidth testID="audience-empty-show-all" />
                    </View>
                )}
            />
        </View>
    );
}

/**
 * A salon with nothing for the client's side: «Этот салон — для мужчин» and «Показать услуги для
 * мужчин», which switches the side, instead of an empty list.
 */
export function AudienceSalonHint({ side }: { side: ClientAudience }) {
    const { t } = useLanguage();
    const { choose } = useAudience();
    return (
        <Card variant="plain" padding="md" style={styles.prompt} testID="audience-salon-hint">
            <Text style={styles.title} accessibilityRole="header">
                {t(side === 'women' ? 'audience.salon.women' : 'audience.salon.men')}
            </Text>
            <Text style={styles.text}>{t('audience.salon.description')}</Text>
            <Button
                title={t(side === 'women' ? 'audience.salon.showWomen' : 'audience.salon.showMen')}
                onPress={() => choose(side)}
                variant="outline"
                fullWidth
                testID={`audience-salon-show-${side}`}
            />
        </Card>
    );
}

const styles = StyleSheet.create({
    prompt: { gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary },
    text: { ...typeScale.body, color: colors.text.secondary },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
    // Three in a row; a narrow screen or a long Kyrgyz label wraps «Всем» to the next line.
    buttonCell: { flexGrow: 1, flexBasis: 96 },
    emptyActions: { gap: space.sm, alignSelf: 'stretch' },
    error: { ...typeScale.caption, color: colors.tone.danger.fg, marginTop: -space.sm },
});
