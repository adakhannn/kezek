import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { launchPlan } from '@shared-client/launchSteps';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { createSelfStaffCard } from '../../manageStaff/api';
import { staffErrorMessage } from '../../manageStaff/errors';
import { usePlanErrorPrompt } from '../billing/planErrors';
import { ui } from '../opsKit/ui';
import { launchStepText, type LaunchChecklist, type LaunchStep, type LaunchStepTarget } from './overviewData';

const SECTION_TEXT = {
    setup: { title: 'ops.home.launch.title', caption: 'ops.home.launch.intro' },
    fix: { title: 'ops.home.launch.fix.title', caption: 'ops.home.launch.introBookable' },
    advice: { title: 'ops.home.launch.advice.title', caption: null },
} as const;

/**
 * What is left before clients can book, and later what is only recommended (which rows: launchPlan, the same as the website's
 * DashboardLaunchChecklist). While nobody can be booked one step stands open with its button and the others wait in one line each.
 */
export function LaunchChecklistSection({
    checklist,
    canAddSelfAsStaff,
    bizId,
    onOpen,
    onChanged,
}: {
    checklist: LaunchChecklist;
    /** «Я тоже работаю мастером», under the step about the masters while it is offered. */
    canAddSelfAsStaff: boolean;
    bizId: string;
    onOpen: (target: LaunchStepTarget) => void;
    onChanged: () => void;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const [busy, setBusy] = useState(false);
    const showPlanError = usePlanErrorPrompt({ bizId });

    const { stage, steps, next, done } = launchPlan(checklist);
    if (!stage || !next) return null;
    const setup = stage === 'setup';
    const { title, caption } = SECTION_TEXT[stage];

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

    const row = (step: LaunchStep) => {
        const text = launchStepText(step);
        return (
            <ListRow
                key={step.key}
                leading={setup ? <StepMark number={steps.indexOf(step) + 1} done={step.done} /> : undefined}
                title={t(text.title)}
                subtitle={setup ? undefined : t(text.hint.key, text.hint.params)}
                subtitleNumberOfLines={3}
                onPress={() => onOpen(step.target)}
                accessibilityHint={step.done ? t('ops.home.launch.stepDone') : undefined}
                testID={`overview-launch-${step.key}`}
            />
        );
    };

    const place = steps.indexOf(next);
    const before = setup ? steps.slice(0, place) : [];
    const after = setup ? steps.slice(place + 1) : steps;
    const open = launchStepText(next);

    return (
        <Section
            title={t(title)}
            caption={[caption ? t(caption) : null, setup ? t('ops.home.launch.progress', { done, total: steps.length }) : null].filter(Boolean).join(' ') || undefined}
            testID="overview-launch"
        >
            {before.length > 0 ? <ListGroup inset>{before.map(row)}</ListGroup> : null}
            {setup ? (
                <Card variant="plain" padding="md" style={styles.open} testID={`overview-launch-${next.key}`}>
                    <View style={styles.openHead}>
                        <StepMark number={place + 1} done={false} now />
                        <Text style={styles.openTitle} accessibilityRole="header">{t(open.title)}</Text>
                    </View>
                    <Text style={ui.muted}>{t(open.hint.key, open.hint.params)}</Text>
                    <Button title={t(open.action)} onPress={() => onOpen(next.target)} fullWidth testID="overview-launch-next" />
                    {next.key === 'staff' && canAddSelfAsStaff ? (
                        <>
                            <Button
                                title={t('ops.home.launch.selfStaff.button')}
                                onPress={() => void addSelf()}
                                loading={busy}
                                variant="outline"
                                fullWidth
                                testID="overview-launch-self-staff"
                            />
                            <Text style={ui.hint}>{t('ops.home.launch.selfStaff.hint')}</Text>
                        </>
                    ) : null}
                </Card>
            ) : null}
            {after.length > 0 ? <ListGroup inset={setup}>{after.map(row)}</ListGroup> : null}
        </Section>
    );
}

function StepMark({ number, done, now = false }: { number: number; done: boolean; now?: boolean }) {
    return (
        <View style={[styles.mark, done ? styles.markDone : now ? styles.markNow : null]}>
            {done
                ? <Ionicons name="checkmark" size={18} color={colors.tone.success.fg} />
                : <Text style={[styles.markText, now ? styles.markTextNow : null]}>{number}</Text>}
        </View>
    );
}

const styles = StyleSheet.create({
    open: { gap: space.sm },
    openHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    openTitle: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    mark: {
        width: 36,
        height: 36,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border.light,
    },
    markDone: { borderWidth: 0, backgroundColor: colors.tone.success.bg },
    markNow: { borderWidth: 0, backgroundColor: colors.accent.primary },
    markText: { ...typeScale.callout, fontWeight: '700', color: colors.text.secondary },
    markTextNow: { color: colors.accent.onFill },
});
