import { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { formatVisitDate } from '@shared-client/visitFormat';

import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { space } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { cancelStaffInvitation, createStaffLink } from './api';
import { staffErrorMessage } from './errors';
import type { StaffAccessState } from './types';
import { ui } from './ui';

const NOBODY: StaffAccessState = { has_account: false, own: false, invited: false, link: null };

/**
 * How the master of this card gets into Kezek (the website's StaffAccess): a one-time link the owner sends themself through the share sheet.
 * The link is answered once, right after it is made, so the sheet opens at once and a button opens it again. Without an account the master
 * sees neither their bookings nor their schedule and cannot open the work screen of the reception.
 */
export function StaffAccess({ bizId, bizName, tz, staff, access = NOBODY, onFind, onChanged }: {
    bizId: string;
    bizName: string | null;
    tz: string;
    staff: { id: string; name: string };
    access?: StaffAccessState;
    /** «Найти аккаунт по телефону или почте». */
    onFind: () => void;
    /** An invitation was made or taken back: the lists behind are out of date. */
    onChanged: () => void;
}) {
    const { t, locale } = useLanguage();
    const [made, setMade] = useState<{ link: string; expires_at: string } | null>(null);
    /** Taken back a moment ago; the card itself is read again after it. */
    const [takenBack, setTakenBack] = useState(false);
    const [busy, setBusy] = useState<'link' | 'cancel' | null>(null);
    const [error, setError] = useState<string | null>(null);

    if (access.has_account) return <Text style={ui.text} testID="staff-access">{t(access.own ? 'manageStaff.staff.access.own' : 'manageStaff.staff.access.linked')}</Text>;

    const date = (iso: string) => formatVisitDate(iso, locale, tz);
    const link = takenBack ? null : access.link;
    const waiting = !takenBack && (access.invited || access.link !== null);
    const failed = (cause: unknown) => setError(staffErrorMessage(cause, t('manageStaff.staff.access.failed'), t));

    const send = async (url: string) => {
        try {
            await Share.share({ message: t('manageStaff.staff.access.message', { name: staff.name, business: bizName ?? 'Kezek', link: url }) });
        } catch (cause) {
            failed(cause);
        }
    };
    const run = async (what: 'link' | 'cancel', command: () => Promise<void>) => {
        setBusy(what);
        setError(null);
        try {
            await command();
            onChanged();
        } catch (cause) {
            failed(cause);
        } finally {
            setBusy(null);
        }
    };
    const make = async () => {
        let url: string | null = null;
        await run('link', async () => {
            const answer = await createStaffLink(bizId, staff.id);
            setMade(answer);
            url = answer.link;
        });
        if (url) await send(url);
    };
    const takeBack = () => run('cancel', async () => {
        await cancelStaffInvitation(bizId, staff.id);
        setTakenBack(true);
    });

    if (made) {
        return (
            <View style={styles.root} testID="staff-access">
                <Text style={ui.text} accessibilityLiveRegion="polite">{t('manageStaff.staff.access.ready')}</Text>
                <Button title={t('manageStaff.staff.access.send')} onPress={() => void send(made.link)} fullWidth testID="staff-access-send" />
                <Text style={ui.muted}>{t('manageStaff.staff.access.once', { date: date(made.expires_at) })}</Text>
                {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            </View>
        );
    }
    return (
        <View style={styles.root} testID="staff-access">
            <Text style={ui.text}>
                {link ? t('manageStaff.staff.access.waiting', { date: date(link.expires_at) }) : t(waiting ? 'manageStaff.staff.access.invited' : 'manageStaff.staff.access.none')}
            </Text>
            <Button
                title={t(link ? 'manageStaff.staff.access.renew' : 'manageStaff.staff.access.make')}
                onPress={() => void make()}
                variant={waiting ? 'outline' : 'primary'}
                loading={busy === 'link'}
                disabled={busy !== null}
                fullWidth
                testID="staff-access-make"
            />
            {link ? <Text style={ui.muted}>{t('manageStaff.staff.access.renewHint')}</Text> : null}
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {waiting ? (
                <Button
                    title={t('manageStaff.staff.card.cancelInvitation')}
                    onPress={() => void takeBack()}
                    variant="ghost"
                    size="sm"
                    loading={busy === 'cancel'}
                    disabled={busy !== null}
                    testID="staff-access-cancel"
                />
            ) : (
                <Button title={t('manageStaff.staff.access.find')} onPress={onFind} variant="ghost" size="sm" testID="staff-access-find" />
            )}
        </View>
    );
}

const styles = StyleSheet.create({ root: { gap: space.md } });
