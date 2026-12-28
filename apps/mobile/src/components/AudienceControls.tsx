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
 * «Женщинам / Мужчинам / Всем» of the map and of a business page, the empty map and the hint of a salon for the
 * other side (the home has its own button, home/AudienceSheet). The choice is a visibility filter, never
 * a booking rule.
 */

type Option = ClientAudience | 'all';
const OPTIONS: readonly Option[] = [...CLIENT_AUDIENCES, 'all'];
const OPTION_KEYS: Record<Option, MobileI18nKey> = {
    women: 'audience.option.women',
    men: 'audience.option.men',
    all: 'audience.option.all',
};

/** The two sides and «Всем», which is also the state before any choice. */
export function AudienceSwitch({ testID = 'audience-switch', compact = false }: { testID?: string; compact?: boolean }) {
    const { t } = useLanguage();
    const { audience, choose, saveFailed } = useAudience();
    const tintSide = audienceTintSide(audience);
    return (
        <View accessibilityLabel={t('audience.switch.label')}>
            <SegmentedTabs
                tabs={OPTIONS.map((key) => ({ key, label: t(OPTION_KEYS[key]) }))}
                value={audience ?? 'all'}
                onChange={(key) => choose(key === 'all' ? null : key)}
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

/** «Для мужчин здесь пока ничего нет» with the ways out: the other side, or everything («Показать все»). */
export function AudienceEmptyState({ audience }: { audience: ClientAudience }) {
    const { t } = useLanguage();
    const { choose } = useAudience();
    const other = otherAudience(audience);
    return (
        <View testID="audience-empty">
            <EmptyState
                icon="search"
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
    emptyActions: { gap: space.sm, alignSelf: 'stretch' },
    error: { ...typeScale.caption, color: colors.tone.danger.fg, marginTop: -space.sm },
});
