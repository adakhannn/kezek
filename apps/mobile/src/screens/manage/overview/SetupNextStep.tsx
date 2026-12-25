import { StyleSheet, Text } from 'react-native';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { ui } from '../opsKit/ui';
import { LAUNCH_STEP_TITLE, launchStepHint, nextLaunchStep, type LaunchChecklist, type LaunchStepTarget } from './overviewData';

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
    const next = nextLaunchStep(checklist);
    const hint = next ? launchStepHint(next, checklist) : null;
    const done = checklist.steps.filter((step) => step.done).length;
    const progress = checklist.steps.length > 0 ? ` · ${t('ops.home.launch.progress', { done, total: checklist.steps.length })}` : '';

    return (
        <Card variant="plain" padding="md" style={styles.card} testID="dashboard-setup">
            <Text style={ui.overline}>{`${t('ops.home.launch.title')}${progress}`}</Text>
            <Text style={styles.title} accessibilityRole="header">{t(next ? LAUNCH_STEP_TITLE[next.key] : 'ops.home.focus.setupTitle')}</Text>
            <Text style={ui.muted}>{hint ? t(hint.key, hint.params) : t('ops.home.focus.setupDesc')}</Text>
            {next ? <Button title={t('ops.home.focus.setupCta')} onPress={() => onOpenStep(next.target)} fullWidth testID="dashboard-setup-next" /> : null}
            <Button title={t('ops.home.launch.all')} variant={next ? 'ghost' : 'primary'} onPress={onOpenAll} fullWidth testID="dashboard-setup-all" />
        </Card>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary },
});
