import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import Badge from '../../../components/ui/Badge';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { radii, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { createSelfStaffCard } from '../../manageStaff/api';
import { staffErrorMessage } from '../../manageStaff/errors';
import { usePlanErrorPrompt } from '../billing/planErrors';
import { LAUNCH_STEP_TITLE, launchStepHint, type LaunchChecklist, type LaunchStepTarget } from './overviewData';

/**
 * The launch checklist of the owner home (the website's DashboardLaunchChecklist): seven tappable
 * rows, «Готово» once steps 1–5 are done (a client can book), 6–7 marked recommended. Hidden when
 * every step is done. «Я сам работаю мастером» sits under the staff step while it is offered.
 */
export function LaunchChecklistSection({
    checklist,
    canAddSelfAsStaff,
    bizId,
    onOpen,
    onChanged,
}: {
    checklist: LaunchChecklist;
    canAddSelfAsStaff: boolean;
    bizId: string;
    onOpen: (target: LaunchStepTarget) => void;
    onChanged: () => void;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const [busy, setBusy] = useState(false);
    const showPlanError = usePlanErrorPrompt({ bizId });

    if (checklist.steps.length === 0 || checklist.steps.every((step) => step.done)) return null;
    const done = checklist.steps.filter((step) => step.done).length;
    const intro = checklist.ready ? 'ops.home.launch.readyText' : checklist.bookable ? 'ops.home.launch.introBookable' : 'ops.home.launch.intro';

    const addSelf = async () => {
        setBusy(true);
        try {
            await createSelfStaffCard(bizId);
            showToast(t('ops.home.launch.selfStaff.created'), 'success');
            onChanged();
        } catch (error) {
            if (showPlanError(error)) return;
            showToast(staffErrorMessage(error, t('ops.home.launch.selfStaff.failed'), t), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section
            title={t('ops.home.launch.title')}
            caption={`${t(intro)} · ${t('ops.home.launch.progress', { done, total: checklist.steps.length })}`}
            testID="overview-launch"
        >
            {checklist.ready ? (
                <View style={styles.ready}>
                    <Badge label={t('ops.home.launch.ready')} tone="success" icon="checkmark-circle" size="md" testID="overview-launch-ready" />
                </View>
            ) : null}
            <ListGroup inset>
                {checklist.steps.flatMap((step, index) => {
                    const hint = launchStepHint(step, checklist);
                    const subtitle = step.required ? t(hint.key, hint.params) : `${t('ops.home.launch.recommended')} · ${t(hint.key, hint.params)}`;
                    const row = (
                        <ListRow
                            key={step.key}
                            leading={(
                                <View style={[styles.stepNumber, step.done && styles.stepDone]}>
                                    {step.done
                                        ? <Ionicons name="checkmark" size={18} color={colors.tone.success.fg} />
                                        : <Text style={styles.stepNumberText}>{index + 1}</Text>}
                                </View>
                            )}
                            title={t(LAUNCH_STEP_TITLE[step.key])}
                            subtitle={subtitle}
                            numberOfLines={3}
                            onPress={() => onOpen(step.target)}
                            accessibilityHint={step.done ? t('ops.home.launch.stepDone') : undefined}
                            testID={`overview-launch-${step.key}`}
                        />
                    );
                    if (step.key !== 'staff' || !canAddSelfAsStaff) return [row];
                    return [
                        row,
                        <ListRow
                            key="selfStaff"
                            icon="person-circle-outline"
                            title={t('ops.home.launch.selfStaff.button')}
                            subtitle={t('ops.home.launch.selfStaff.hint')}
                            onPress={busy ? undefined : () => void addSelf()}
                            disabled={busy}
                            numberOfLines={2}
                            testID="overview-launch-self-staff"
                        />,
                    ];
                })}
            </ListGroup>
        </Section>
    );
}

const styles = StyleSheet.create({
    ready: { flexDirection: 'row' },
    stepNumber: {
        width: 36,
        height: 36,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.warning.bg,
    },
    stepDone: { backgroundColor: colors.tone.success.bg },
    stepNumberText: { ...typeScale.callout, fontWeight: '700', color: colors.tone.warning.fg },
});
