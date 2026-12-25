import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { formatStaffName } from '@shared-client/i18n';
import type { DeskOverview } from '@shared-client/reception';
import { formatVisitDate, formatVisitWhen } from '@shared-client/visitFormat';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import Sheet from '../../../components/ui/Sheet';
import { MIN_TOUCH_TARGET } from '../../../constants/accessibility';
import { colors } from '../../../constants/colors';
import { space } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton, ui } from '../opsKit/ui';
import { changeDevice, markPeople, type DeviceChange, type Reception } from './receptionApi';
import ReceptionConnectForm from './ReceptionConnectForm';
import { useReception, useReceptionCommands } from './useReception';

type Commands = ReturnType<typeof useReceptionCommands>;

/** «Планшеты и сотрудники» of the owner, as on the website (DeskSettings): the tablets, who opens the work screen on them, and who did what. */
export default function ManageReceptionTabletsScreen() {
    const { bizId, connect } = useRoute<RouteProp<RootStackParamList, 'ManageReceptionTablets'>>().params;
    const { t, locale } = useLanguage();
    const overview = useReception(bizId);
    const commands = useReceptionCommands(bizId);
    const [pulled, setPulled] = useState(false);

    if (overview.isPending) return <ScreenSkeleton testID="reception-tablets-loading" />;
    if (overview.data === undefined) return <LoadError screen title={t('receptionOwner.loadError')} onRetry={() => void overview.refetch()} />;
    if (overview.data === null) return <Screen testID="reception-tablets-off"><EmptyState icon="tablet-portrait-outline" title={t('receptionOwner.log.disabled')} /></Screen>;

    const view = overview.data;
    const nameOf = (name: string | null) => formatStaffName(name, locale) || t('clientCard.noName');
    const reread = async () => {
        setPulled(true);
        await overview.refetch();
        setPulled(false);
    };
    return (
        <Screen keyboard refreshing={pulled} onRefresh={reread} testID="reception-tablets-screen">
            <Text style={ui.muted}>{t('receptionOwner.limits')}</Text>
            <Section title={t('receptionOwner.devices')} testID="reception-devices">
                {view.devices.length === 0 ? <Text style={ui.muted}>{t('receptionOwner.noDevices')}</Text> : view.devices.map((device) => (
                    <DeviceCard key={device.id} bizId={bizId} device={device} branch={view.branches.find(({ id }) => id === device.branch_id)?.name ?? ''} timeZone={view.time_zone} commands={commands} />
                ))}
            </Section>
            <ReceptionConnectForm bizId={bizId} first={view.devices.length === 0} branches={view.branches} timeZone={view.time_zone} startOpen={connect === true} commands={commands} />
            <Section title={t('receptionOwner.people')} testID="reception-people">
                <Text style={ui.muted}>{t('receptionOwner.peopleHint')}</Text>
                {view.branches.map((branch) => <BranchPeople key={branch.id} bizId={bizId} branch={branch} view={view} commands={commands} />)}
                {view.without_account > 0 ? <Text style={ui.muted}>{t('receptionOwner.withoutAccount', { count: view.without_account })}</Text> : null}
            </Section>
            <History title={t('receptionOwner.openings')} testID="reception-openings" rows={view.openings.map((item) => ({
                title: nameOf(item.name), text: [formatVisitWhen(item.opened_at, item.until, locale, view.time_zone), item.device_name],
            }))} />
            <History title={t('receptionOwner.log')} testID="reception-log" rows={view.log.map((item) => ({
                // A server newer than the app may name what this app has no words for.
                title: t(`receptionOwner.log.${item.action}` as MobileI18nKey, t('receptionOwner.title')), text: [formatVisitDate(item.at, locale, view.time_zone), item.device_name, ...new Set([item.actor_name, item.target_name].map((name) => formatStaffName(name, locale)))],
            }))} />
        </Screen>
    );
}

/** The refusal stands where the button was pressed. */
function Refusal({ of, refused }: { of: string; refused: Commands['refused'] }) {
    return refused?.key === of ? <FeedbackBanner variant="danger" compact message={refused.text} /> : null;
}

function DeviceCard({ bizId, device, branch, timeZone, commands }: { bizId: string; device: DeskOverview['devices'][number]; branch: string; timeZone: string; commands: Commands }) {
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const { busy, refused, send } = commands;
    const [name, setName] = useState<string | null>(null);
    const when = (iso: string) => formatVisitWhen(iso, null, locale, timeZone);
    const change = (body: DeviceChange) => send(device.id, () => changeDevice(bizId, device.id, body));
    const disconnect = async () => {
        const agreed = await confirm({
            title: t('receptionOwner.disconnectTitle'), message: t('receptionOwner.disconnectText', { name: device.name }),
            confirmLabel: t('receptionOwner.disconnect'), cancelLabel: t('manageStaff.common.cancel'), variant: 'danger',
        });
        if (agreed) await change({ action: 'disconnect' });
    };
    const rename = async (next: string) => { if (await change({ action: 'rename', name: next })) setName(null); };
    return (
        <Card variant="plain" padding="md" style={styles.card} testID={`reception-device-${device.id}`}>
            <View>
                <Text style={ui.strong}>{device.name}</Text>
                {branch ? <Text style={ui.muted}>{branch}</Text> : null}
                {device.copied_at ? null : (
                    <Text style={ui.muted}>{[t('receptionOwner.seen', { date: when(device.last_seen_at) }), t('receptionOwner.expires', { date: when(device.expires_at) })].join(' · ')}</Text>
                )}
            </View>
            {device.copied_at ? <FeedbackBanner variant="danger" compact message={t('receptionOwner.copied', { date: when(device.copied_at) })} /> : null}
            {device.blocked && !device.copied_at ? <FeedbackBanner variant="warning" compact message={t('receptionOwner.blocked')} /> : null}
            <Refusal of={device.id} refused={refused} />
            {device.copied_at ? null : name !== null ? (
                <View>
                    <FormField label={t('receptionOwner.deviceName')} value={name} maxLength={60} onChangeText={setName} autoFocus testID="reception-rename-field" />
                    <View style={ui.wrap}>
                        <Button title={t('manageStaff.common.save')} onPress={() => void rename(name.trim())} size="sm" loading={busy === device.id} disabled={busy !== null || !name.trim()} testID="reception-rename-save" />
                        <Button title={t('manageStaff.common.cancel')} onPress={() => setName(null)} variant="ghost" size="sm" disabled={busy !== null} testID="reception-rename-cancel" />
                    </View>
                </View>
            ) : (
                <View style={ui.wrap}>
                    {device.blocked ? <Button title={t('receptionOwner.unblock')} onPress={() => void change({ action: 'unblock' })} size="sm" loading={busy === device.id} disabled={busy !== null} testID="reception-unblock" /> : null}
                    <Button title={t('receptionOwner.rename')} onPress={() => setName(device.name)} variant="outline" size="sm" disabled={busy !== null} testID="reception-rename" />
                    <Button title={t('receptionOwner.disconnect')} onPress={() => void disconnect()} variant="dangerText" size="sm" disabled={busy !== null} testID="reception-disconnect" />
                </View>
            )}
        </Card>
    );
}

/** Who opens the work screen in one branch. Its administrators are there by themselves. */
function BranchPeople({ bizId, branch, view, commands }: { bizId: string; branch: DeskOverview['branches'][number]; view: Reception; commands: Commands }) {
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const { busy, refused, send } = commands;
    const [adding, setAdding] = useState(false);
    const key = `people:${branch.id}`;
    const nameOf = (name: string | null) => formatStaffName(name, locale) || t('clientCard.noName');
    const there = new Set(branch.people.map(({ user_id }) => user_id));
    const others = view.team.filter(({ user_id }) => !there.has(user_id));
    const masters = others.filter(({ branch_id, owner }) => !owner && branch_id === branch.id);
    const branchName = (id: string | null) => (view.branches.length > 1 ? view.branches.find((item) => item.id === id)?.name : undefined);
    const mark = (ids: string[], on: boolean) => send(key, () => markPeople(bizId, branch.id, ids, on));
    const add = (ids: string[]) => { setAdding(false); void mark(ids, true); };
    const remove = async (person: DeskOverview['branches'][number]['people'][number]) => {
        const agreed = await confirm({
            title: t('receptionOwner.removeTitle'), message: t('receptionOwner.removeText', { name: nameOf(person.name) }),
            confirmLabel: t('receptionOwner.remove'), cancelLabel: t('manageStaff.common.cancel'), variant: 'danger',
        });
        if (agreed) await mark([person.user_id], false);
    };
    return (
        <Card variant="plain" padding="md" style={styles.card} testID={`reception-people-${branch.id}`}>
            <Text style={ui.strong}>{branch.name}</Text>
            {branch.people.length === 0 ? <Text style={ui.muted}>{t('receptionOwner.nobody')}</Text> : branch.people.map((person) => {
                const about = [person.automatic ? t('receptionOwner.automatic') : null,
                    person.last_open_at ? t('receptionOwner.lastOpen', { date: formatVisitWhen(person.last_open_at, null, locale, view.time_zone) }) : null].filter(Boolean).join(' · ');
                return (
                    <View key={person.user_id} style={styles.person}>
                        <View style={styles.personText}>
                            <Text style={ui.text}>{nameOf(person.name)}</Text>
                            {about ? <Text style={ui.muted}>{about}</Text> : null}
                        </View>
                        {person.automatic ? null : (
                            <Button
                                title={t('receptionOwner.remove')} accessibilityLabel={`${t('receptionOwner.remove')}: ${nameOf(person.name)}`} onPress={() => void remove(person)}
                                variant="ghost" size="sm" disabled={busy !== null} testID={`reception-remove-${person.user_id}`}
                            />
                        )}
                    </View>
                );
            })}
            <Refusal of={key} refused={refused} />
            {others.length > 0 ? (
                <Button title={t('receptionOwner.add')} onPress={() => setAdding(true)} variant="outline" loading={busy === key} disabled={busy !== null} fullWidth testID={`reception-add-${branch.id}`} />
            ) : null}
            <Sheet visible={adding} onClose={() => setAdding(false)} title={t('receptionOwner.add')} testID="reception-add-sheet">
                <ListGroup>
                    {masters.length > 1 ? <ListRow icon="people-outline" title={t('receptionOwner.addAll')} value={String(masters.length)} chevron={false} onPress={() => add(masters.map(({ user_id }) => user_id))} testID="reception-add-all" /> : null}
                    {others.map((person) => (
                        <ListRow
                            key={person.user_id} title={[nameOf(person.name), person.owner ? t('receptionOwner.you') : null].filter(Boolean).join(' · ')} subtitle={branchName(person.branch_id)}
                            numberOfLines={2} chevron={false} onPress={() => add([person.user_id])} testID={`reception-pick-${person.user_id}`}
                        />
                    ))}
                </ListGroup>
            </Sheet>
        </Card>
    );
}

function History({ title, rows, testID }: { title: string; rows: { title: string; text: (string | null)[] }[]; testID: string }) {
    const [open, setOpen] = useState(false);
    if (rows.length === 0) return null;
    return (
        <ListGroup testID={testID}>
            <Pressable
                onPress={() => setOpen((shown) => !shown)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={title}
                style={({ pressed }) => [styles.toggle, pressed ? ui.pressed : null]} testID={`${testID}-toggle`}
            >
                <Text style={[ui.strong, styles.personText]}>{title}</Text>
                <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.text.tertiary} />
            </Pressable>
            {open ? rows.map((row, index) => <ListRow key={index} title={row.title} subtitle={row.text.filter(Boolean).join(' · ')} numberOfLines={2} subtitleNumberOfLines={3} />) : null}
        </ListGroup>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.md },
    person: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_TARGET },
    personText: { flex: 1, minWidth: 0 },
    toggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_TARGET, paddingHorizontal: space.lg, paddingVertical: space.md },
});
