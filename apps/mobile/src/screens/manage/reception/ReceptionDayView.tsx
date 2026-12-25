import { StyleSheet, Text, View } from 'react-native';
import { formatStaffName } from '@shared-client/i18n';
import {
    claimLines, dayScale, dayTotals, hadDay, masterCounts, masterFree, masterNow, masterRibbon, masterShift, masterWays, receptionDuration,
    type DayScale, type DeskDay, type DeskDayMaster, type MasterNow, type Ribbon, type RibbonPart,
} from '@shared-client/reception';
import { formatVisitTime } from '@shared-client/visitFormat';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import StatTile, { StatGrid } from '../../../components/ui/StatTile';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { receptionWords } from '../../reception/deskPhoneApi';
import { ui } from '../opsKit/ui';

const RIBBON = 12;

/** One day of one branch, as on the website (DayView): what does not agree, who is with whom now, and how the day of every master went. */
export default function ReceptionDayView({ day, late, onQueueSettings }: { day: DeskDay; late: boolean; onQueueSettings: () => void }) {
    const { t, locale } = useLanguage();
    const words = receptionWords(t);
    const nameOf = (name: string | null) => formatStaffName(name, locale) || t('clientCard.noName');
    const present = day.staff.flatMap((master) => { const now = masterNow(master, day, words); return now ? [{ master, now }] : []; });
    // Those at work first, in their usual order: a name does not wander when its state changes.
    const rows = [...present.filter(({ now }) => now.tone !== 'away'), ...present.filter(({ now }) => now.tone === 'away')];
    const masters = day.staff.filter(hadDay);
    const totals = dayTotals(day);
    const scale = dayScale(day);
    const at = formatVisitTime(day.at, day.time_zone);
    return (
        <>
            {late ? <FeedbackBanner variant="warning" compact message={t('receptionDay.late', { time: at })} /> : null}
            {day.queue ? null : (
                <FeedbackBanner
                    message={t('receptionDay.queueOff')}
                    action={<Button title={t('receptionDay.queueOffAction')} onPress={onQueueSettings} variant="outline" size="sm" testID="reception-queue-settings" />}
                />
            )}
            {day.claims.length > 0 ? (
                <Section title={t('receptionDay.claims')} testID="reception-claims">
                    <ListGroup>
                        {day.claims.map((claim) => {
                            const { who, what } = claimLines(claim, day.time_zone, words, locale);
                            return <ListRow key={claim.entry_id} icon="alert-circle-outline" iconTone="warning" title={who} subtitle={what} numberOfLines={2} subtitleNumberOfLines={5} />;
                        })}
                    </ListGroup>
                    <Text style={ui.muted}>{t('receptionDay.claimsHint')}</Text>
                </Section>
            ) : null}
            {rows.length > 0 ? (
                <Section title={t('receptionDay.now')} caption={t('receptionDay.at', { time: at })} testID="reception-now">
                    <ListGroup>
                        {rows.map(({ master, now }) => (
                            <ListRow
                                key={master.id}
                                leading={<View style={[styles.dot, DOT[now.tone]]} />}
                                title={nameOf(master.name)}
                                subtitle={[now.text, now.more, now.noShift ? t('receptionDay.noShift') : null].filter(Boolean).join(' · ')}
                                numberOfLines={2}
                                subtitleNumberOfLines={4}
                                testID={`reception-now-${master.id}`}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}
            {masters.length === 0 ? <Text style={ui.muted}>{t(day.day === day.today ? 'receptionDay.nobodyToday' : 'receptionDay.nobodyDay')}</Text> : (
                <Section title={t('receptionDay.day')} testID="reception-masters">
                    <StatGrid>
                        <StatTile label={t('receptionDay.total.served')} value={String(totals.served)} testID="reception-total-served" />
                        <StatTile label={t('receptionDay.total.tablet')} value={String(totals.tablet)} testID="reception-total-tablet" />
                        <StatTile label={t('receptionDay.total.missed')} value={String(totals.missed)} testID="reception-total-missed" />
                        <StatTile label={t('receptionDay.total.free')} value={receptionDuration(totals.free_min, words)} testID="reception-total-free" />
                    </StatGrid>
                    <Text style={ui.muted}>{t('receptionDay.dayHint')}</Text>
                    {masters.map((master) => <MasterDay key={master.id} master={master} name={nameOf(master.name)} day={day} scale={scale} />)}
                </Section>
            )}
        </>
    );
}

function MasterDay({ master, name, day, scale }: { master: DeskDayMaster; name: string; day: DeskDay; scale: DayScale | null }) {
    const { t } = useLanguage();
    const words = receptionWords(t);
    const [shift, ways, free] = [masterShift(master, day, words), masterWays(master.counts, words), masterFree(master, day.time_zone, words)];
    const ribbon = masterRibbon(master, day, scale);
    return (
        <Card variant="plain" padding="md" style={styles.master} testID={`reception-master-${master.id}`}>
            <View>
                <Text style={ui.strong}>{name}</Text>
                {shift ? <Text style={ui.muted}>{shift}</Text> : null}
            </View>
            {scale && ribbon ? <DayLine ribbon={ribbon} scale={scale} timeZone={day.time_zone} /> : null}
            <Text style={styles.counts}>{masterCounts(master.counts, words).map(({ text }) => text).join(' · ')}</Text>
            {ways ? <Text style={ui.muted}>{ways}</Text> : null}
            {free ? <Text style={ui.muted}>{free}</Text> : null}
        </Card>
    );
}

const place = ({ left, width }: RibbonPart) => ({ left: `${left}%`, width: `${width}%` }) as const;

/** The day as a line: thick with a client, thin without, so that it reads without colours. The same is said in words below it, so it is not read aloud. */
function DayLine({ ribbon: { work, visits }, scale, timeZone }: { ribbon: Ribbon; scale: DayScale; timeZone: string }) {
    return (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="reception-ribbon">
            <View style={styles.ribbon}>
                {work.map((part, index) => <View key={`w${index}`} style={[styles.work, place(part)]} />)}
                {visits.map((part, index) => <View key={`v${index}`} style={[styles.visit, place(part)]} />)}
            </View>
            <View style={ui.rowBetween}>
                <Text style={ui.hint}>{formatVisitTime(new Date(scale.start), timeZone)}</Text>
                <Text style={ui.hint}>{formatVisitTime(new Date(scale.end), timeZone)}</Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    dot: { width: 10, height: 10, borderRadius: 5 },
    busy: { backgroundColor: colors.accent.fill },
    free: { borderWidth: 2, borderColor: colors.accent.fill },
    away: { backgroundColor: colors.border.light },
    master: { gap: space.sm },
    counts: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary },
    ribbon: { height: RIBBON, marginBottom: space.xxs },
    work: { position: 'absolute', top: (RIBBON - 4) / 2, height: 4, borderRadius: 2, backgroundColor: colors.border.light },
    // The border in the colour of the card keeps two visits in a row apart.
    visit: { position: 'absolute', top: 0, height: RIBBON, minWidth: 4, borderRadius: radii.xs, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.surface.card, backgroundColor: colors.accent.fill },
});
/** Next to the words, never instead of them. */
const DOT: Record<MasterNow['tone'], object> = { busy: styles.busy, free: styles.free, away: styles.away };
