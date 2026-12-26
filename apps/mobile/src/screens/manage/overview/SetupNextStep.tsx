import { StyleSheet, Text } from 'react-native';
import { launchPlan } from '@shared-client/launchSteps';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { ui } from '../opsKit/ui';
import { launchStepText, type LaunchChecklist, type LaunchStepTarget } from './overviewData';

/**
 * «Бизнес» of a business clients cannot book yet: the next launch step stands where «Новая запись» will be, since a booking
 * needs a branch, a service and a master. The website's home does the same: the setup first, the button once it can work.
 */
export function SetupNextStep({ checklist, onOpenStep, onOpenAll }: {
    checklist: LaunchChecklist;
    onOpenStep: (target: LaunchStepTarget) => void;
    onOpenAll: () => void;
}) {
    const { t } = useLanguage();
    const { next, steps, done } = launchPlan(checklist);
    if (!next) return null;
    const { title, hint, action } = launchStepText(next);

    return (
        <Card variant="plain" padding="md" style={styles.card} testID="dashboard-setup">
            <Text style={ui.overline}>{`${t('ops.home.launch.title')} · ${t('ops.home.launch.progress', { done, total: steps.length })}`}</Text>
            <Text style={styles.title} accessibilityRole="header">{t(title)}</Text>
            <Text style={ui.muted}>{t(hint.key, hint.params)}</Text>
            <Button title={t(action)} onPress={() => onOpenStep(next.target)} fullWidth testID="dashboard-setup-next" />
            <Button title={t('ops.home.launch.all')} variant="ghost" onPress={onOpenAll} fullWidth testID="dashboard-setup-all" />
        </Card>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary },
});
