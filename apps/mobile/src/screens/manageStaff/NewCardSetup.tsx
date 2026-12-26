import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getServiceName } from '@shared-client/i18n';

import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Section from '../../components/ui/Section';
import { CheckboxRow } from '../../components/ui/SelectionRow';
import TickList from '../../components/ui/TickList';
import { space } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import type { NewCardRequest, NewCardSetup } from './api';
import type { CardBranch } from './cardBranches';
import { weekInWords } from './explicitSchedule';
import { StaffAccess } from './StaffAccess';
import { OptionList, ui } from './ui';

/**
 * What a new master gets together with the name, so that clients can book them at once: the branch, every service of it and its
 * hours. All of it is on from the start, and the owner clears what does not fit (the website's NewCardSetup).
 */
export function useNewCardSetup(branches: CardBranch[]) {
    const [branchId, setBranchId] = useState('');
    const [notDoing, setNotDoing] = useState<ReadonlySet<string>>(new Set());
    const [ownHours, setOwnHours] = useState(false);
    const branch = branches.find(({ id }) => id === branchId) ?? branches[0] ?? null;
    const serviceIds = (branch?.services ?? []).map(({ id }) => id).filter((id) => !notDoing.has(id));
    const request: NewCardRequest = { branchId: branch?.id ?? '', serviceIds, branchHours: Boolean(branch?.week) && !ownHours };
    return {
        branch,
        serviceIds,
        ownHours,
        setBranchId,
        setOwnHours,
        tick: (ids: string[], on: boolean) => setNotDoing((current) => new Set(on ? [...current].filter((id) => !ids.includes(id)) : [...current, ...ids])),
        request,
    };
}

export function NewCardSetupFields({ branches, setup, disabled }: { branches: CardBranch[]; setup: ReturnType<typeof useNewCardSetup>; disabled: boolean }) {
    const { t, locale } = useLanguage();
    const { branch } = setup;
    return (
        <>
            {branches.length > 1 ? (
                <Section title={t('manageStaff.staff.new.branch.label')}>
                    <OptionList
                        card
                        options={branches.map(({ id, name }) => ({ value: id, label: name }))}
                        value={branch?.id ?? ''}
                        onChange={setup.setBranchId}
                        disabled={disabled}
                        testID="manage-staff-new-branch"
                    />
                </Section>
            ) : null}
            {branch && branch.services.length > 0 ? (
                <TickList
                    // Another branch has other services: its list opens folded again.
                    key={branch.id}
                    label={t('manageStaff.staff.new.services')}
                    hint={t('manageStaff.staff.new.servicesHint')}
                    items={branch.services.map((service) => ({
                        id: service.id,
                        title: getServiceName(service, locale),
                        note: service.active ? undefined : t('catalog.services.status.hidden'),
                    }))}
                    ticked={new Set(setup.serviceIds)}
                    onChange={setup.tick}
                    disabled={disabled}
                    testID="manage-staff-new-services"
                />
            ) : null}
            {branch?.week ? (
                <View style={[ui.optionCard, styles.hours]}>
                    <CheckboxRow
                        label={t('manageStaff.staff.new.schedule')}
                        hint={weekInWords(branch.week, t).join(', ')}
                        checked={!setup.ownHours}
                        onChange={(on) => setup.setOwnHours(!on)}
                        disabled={disabled}
                        testID="manage-staff-new-hours"
                    />
                    <Text style={ui.muted}>{t('manageStaff.staff.new.scheduleHint')}</Text>
                </View>
            ) : null}
        </>
    );
}

/** A card just added in one of the three ways; `setup` is null when nothing new was set on it, `master` is whom a card without an account can invite. */
export type NewCard = { id: string; title: string; text?: string; setup: NewCardSetup | null; master?: string };

/** Takes the place of the form: what was saved with the card and what is left to do on it. */
export function NewCardResult({ card, bizId, bizName, tz, onMore, onOpen, onFind, onChanged }: {
    card: NewCard;
    bizId: string;
    bizName: string | null;
    tz: string;
    /** Null after a card was linked: there is nobody else to add here. */
    onMore: (() => void) | null;
    onOpen: () => void;
    onFind: () => void;
    onChanged: () => void;
}) {
    const { t } = useLanguage();
    const { setup } = card;
    const lost = setup !== null && (setup.services_linked === null || setup.schedule_error === 'failed');
    const facts = setup === null ? [] : [
        setup.services_linked === null
            ? t('manageStaff.staff.new.done.servicesLost')
            : setup.services_linked > 0 ? t('manageStaff.staff.new.done.services', { count: setup.services_linked }) : t('manageStaff.staff.new.done.noServices'),
        setup.schedule_error === 'failed'
            ? t('manageStaff.staff.new.done.scheduleLost')
            : t(setup.schedule_initialized ? 'manageStaff.staff.new.done.schedule' : 'manageStaff.staff.new.done.noSchedule'),
    ];
    const text = [card.text, ...facts].filter(Boolean).join(' ');
    return (
        <>
            <FeedbackBanner variant={lost ? 'warning' : 'success'} title={text ? card.title : undefined} message={text || card.title} />
            {card.master ? (
                <Section title={t('manageStaff.staff.access.title')}>
                    <View style={ui.card}>
                        <StaffAccess bizId={bizId} bizName={bizName} tz={tz} staff={{ id: card.id, name: card.master }} onFind={onFind} onChanged={onChanged} />
                    </View>
                </Section>
            ) : null}
            <View style={styles.actions}>
                {onMore ? <Button title={t('manageStaff.staff.new.done.more')} onPress={onMore} variant={card.master ? 'secondary' : 'primary'} fullWidth testID="manage-staff-new-more" /> : null}
                <Button title={t('manageStaff.staff.new.done.open')} onPress={onOpen} variant="outline" fullWidth testID="manage-staff-new-open" />
            </View>
        </>
    );
}

const styles = StyleSheet.create({
    hours: { paddingBottom: space.md },
    actions: { gap: space.sm },
});
