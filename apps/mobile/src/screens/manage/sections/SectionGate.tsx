import { useState, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import type { SwitchableSection } from '@shared-client/sections';

import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Screen from '../../../components/ui/Screen';
import { space } from '../../../constants/theme';
import { useCurrentStaff } from '../../../hooks/useCurrentStaff';
import { useLanguage } from '../../../i18n';
import { catalogErrorText } from '../catalog/catalogErrors';
import { ScreenSkeleton } from '../opsKit/ui';
import { saveSection, type SectionsActor } from './sectionsApi';
import { useBusinessSections } from './useBusinessSections';

/**
 * A screen of a section, or «Раздел выключен» while the owner keeps it off: an old push, a link or a screen opened before
 * the switch (docs/BUSINESS_SECTIONS.md). ownerBizId: the business whose owner can switch it on right here. createsNew: a
 * screen that only creates something, closed while sold packages are still served (closing) too. past: the owner may look at
 * what was recorded before («Финансы»), by the route's own `past` parameter. waits: false draws the screen before the answer,
 * for the master's shift, which must open without a connection.
 */
function SectionGate({ actor, section, ownerBizId, createsNew = false, past = false, waits = true, children }: {
    actor: SectionsActor | null; section: SwitchableSection; ownerBizId?: string; createsNew?: boolean; past?: boolean; waits?: boolean; children: ReactNode;
}) {
    const { t } = useLanguage();
    const viewingPast = (useRoute().params as { past?: boolean } | undefined)?.past === true;
    const sections = useBusinessSections(actor);
    if (sections.pending && waits) return <ScreenSkeleton testID="section-gate-loading" />;
    if (createsNew ? sections.acceptsNew(section) : !sections.isOff(section)) return children;
    if (past && viewingPast && sections.canEdit) {
        return (
            <View style={styles.past}>
                <View style={styles.note} testID="finance-past-note"><FeedbackBanner variant="info" message={t('sections.financePast.note')} compact /></View>
                <View style={styles.past}>{children}</View>
            </View>
        );
    }
    return <SectionOff section={section} ownerBizId={sections.canEdit ? ownerBizId : undefined} past={past && sections.canEdit} />;
}

/** «Включить» right where the owner meets a section that is off. */
export function useTurnOnSection(section: SwitchableSection) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const turnOn = async (bizId: string) => {
        setSaving(true);
        setError(null);
        try {
            await saveSection(bizId, section, true);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['business-sections'] }),
                queryClient.invalidateQueries({ queryKey: ['manage', bizId] }),
            ]);
        } catch (failure) {
            setError(catalogErrorText(failure, t('sections.saveError'), t));
        } finally {
            setSaving(false);
        }
    };
    return { saving, error, turnOn };
}

function SectionOff({ section, ownerBizId, past = false }: { section: SwitchableSection; ownerBizId?: string; past?: boolean }) {
    const { t } = useLanguage();
    const navigation = useNavigation();
    const { saving, error, turnOn } = useTurnOnSection(section);

    return (
        <Screen testID="section-off">
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <EmptyState
                icon="eye-off-outline"
                title={t('sections.hidden.title', { name: t(`sections.${section}`) })}
                message={ownerBizId ? t('sections.hidden.owner') : t('sections.hidden.member')}
                action={ownerBizId
                    ? <Button title={t('sections.turnOn')} onPress={() => void turnOn(ownerBizId)} loading={saving} fullWidth testID="section-turn-on" />
                    : undefined}
            />
            {past ? (
                <Button title={t('sections.financePast.open')} onPress={() => navigation.setParams({ past: true } as never)} variant="outline" fullWidth testID="section-past" />
            ) : null}
        </Screen>
    );
}

/** A management screen of the section: the business is the one its route names. */
export function withManageSection<P extends object>(ScreenComponent: ComponentType<P>, section: SwitchableSection, { createsNew = false, past = false } = {}) {
    function ManageSection(props: P) {
        const bizId = (useRoute().params as { bizId?: string } | undefined)?.bizId;
        return (
            <SectionGate actor={bizId ? { bizId } : null} section={section} ownerBizId={bizId} createsNew={createsNew} past={past}>
                <ScreenComponent {...props} />
            </SectionGate>
        );
    }
    ManageSection.displayName = `ManageSection(${ScreenComponent.displayName || ScreenComponent.name || 'Screen'})`;
    return ManageSection;
}

/** A master's screen of the section: the card the route names (a push) when it is theirs, else the current one. */
export function withStaffSection(ScreenComponent: ComponentType, section: SwitchableSection, { waits = true } = {}) {
    function StaffSection() {
        const requested = (useRoute().params as { staffId?: string } | undefined)?.staffId;
        const current = useCurrentStaff();
        const card = current.staffRecords.find((record) => record.id === requested) ?? current.staffInfo;
        // The screen itself draws the loading and the «not a master» cases.
        return (
            <SectionGate actor={card ? { staffId: card.id } : null} section={section} waits={waits}>
                <ScreenComponent />
            </SectionGate>
        );
    }
    StaffSection.displayName = `StaffSection(${ScreenComponent.displayName || ScreenComponent.name || 'Screen'})`;
    return StaffSection;
}

const styles = StyleSheet.create({
    past: { flex: 1 },
    note: { paddingHorizontal: space.lg, paddingTop: space.md },
});
