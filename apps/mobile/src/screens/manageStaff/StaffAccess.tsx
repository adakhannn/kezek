import { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { formatVisitDate } from '@shared-client/visitFormat';

import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { space } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useLanguage } from '../../i18n';
import { cancelStaffInvitation, createStaffLink, detachStaffAccount } from './api';
import { staffErrorMessage } from './errors';
import type { StaffAccessState } from './types';
import { ui } from './ui';

const NOBODY: StaffAccessState = { has_account: false, own: false, invited: false, link: null };

/**
 * How the master of this card gets into Kelchi (the website's StaffAccess): a one-time link the owner sends themself through the share sheet.
 * The link is answered once, right after it is made, so the sheet opens at once and a button opens it again. Without an account the master
 * sees neither their bookings nor their schedule and cannot open the work screen of the reception.
 * A linked card says whose account it is: the link may have been opened by another person, and the owner takes the card back here.
 */
export function StaffAccess({ bizId, bizName, tz, staff, access = NOBODY, active = true, onFind, onChanged }: {
    bizId: string;
    bizName: string | null;
    tz: string;
    staff: { id: string; name: string };
    access?: StaffAccessState;
    /** False: the card is hidden, and its account cannot get in. */
    active?: boolean;
    /** «Найти аккаунт по телефону или почте». */
    onFind: () => void;
    /** An invitation was made or taken back, or the account was taken off: the lists behind are out of date. */
    onChanged: () => void;
}) {
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const [made, setMade] = useState<{ link: string; expires_at: string } | null>(null);
    /** Taken back a moment ago; the card itself is read again after it. */
    const [takenBack, setTakenBack] = useState(false);
    /** What the card said when its account was taken off; the next link may bring another account to it. */
    const [detachedFrom, setDetachedFrom] = useState<StaffAccessState | null>(null);
    const [busy, setBusy] = useState<'link' | 'cancel' | 'detach' | null>(null);
    const [error, setError] = useState<string | null>(null);

    // «8 янв.» brings a dot of its own: the sentence does not end with two.
    const until = (key: 'manageStaff.staff.access.once' | 'manageStaff.staff.access.waiting', iso: string) => t(key, { date: formatVisitDate(iso, locale, tz) }).replace('..', '.');
    const link = takenBack ? null : access.link;
    const waiting = !takenBack && (access.invited || access.link !== null);
    const detached = detachedFrom !== null && (detachedFrom === access || !access.has_account);
    const failed = (cause: unknown) => setError(staffErrorMessage(cause, t('manageStaff.staff.access.failed'), t));

    const send = async (url: string) => {
        try {
            await Share.share({ message: t('manageStaff.staff.access.message', { name: staff.name, business: bizName ?? 'Kelchi', link: url }) });
        } catch (cause) {
            failed(cause);
        }
    };
    const run = async (what: 'link' | 'cancel' | 'detach', command: () => Promise<void>) => {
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

    if (access.has_account && !detached) {
        const { account } = access;
        const linked = t(access.own ? 'manageStaff.staff.access.own' : active ? 'manageStaff.staff.access.linked' : 'manageStaff.staff.access.closed');
        if (access.own || !account) return <Text style={ui.text} testID="staff-access">{linked}</Text>;
        const label = [account.name, account.contact].filter(Boolean).join(' · ');
        const detach = async () => {
            const question = t('manageStaff.staff.access.detachText', { name: staff.name });
            const accepted = await confirm({
                title: t('manageStaff.staff.access.detachTitle'),
                message: account.administrator ? `${question}\n\n${t('manageStaff.staff.access.detachAdministrator')}` : question,
                confirmLabel: t('manageStaff.staff.access.detach'),
                cancelLabel: t('manageStaff.common.cancel'),
                variant: 'danger',
            });
            if (!accepted) return;
            await run('detach', async () => {
                await detachStaffAccount(bizId, staff.id);
                setDetachedFrom(access);
            });
        };
        return (
            <View style={styles.root} testID="staff-access">
                <Text style={ui.text}>{linked}</Text>
                {label ? <Text style={ui.text}>{t('manageStaff.staff.access.account', { account: label })}</Text> : null}
                {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                <Button
                    title={t('manageStaff.staff.access.detach')}
                    onPress={() => void detach()}
                    variant="outline"
                    loading={busy === 'detach'}
                    disabled={busy !== null}
                    fullWidth
                    testID="staff-access-detach"
                />
                <Text style={ui.muted}>{t('manageStaff.staff.access.detachHint')}</Text>
            </View>
        );
    }
    if (made) {
        return (
            <View style={styles.root} testID="staff-access">
                <Text style={ui.text} accessibilityLiveRegion="polite">{t('manageStaff.staff.access.ready')}</Text>
                <Button title={t('manageStaff.staff.access.send')} onPress={() => void send(made.link)} fullWidth testID="staff-access-send" />
                <Text style={ui.muted}>{until('manageStaff.staff.access.once', made.expires_at)}</Text>
                {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            </View>
        );
    }
    return (
        <View style={styles.root} testID="staff-access">
            {detached ? <Text style={ui.text} accessibilityLiveRegion="polite">{t('manageStaff.staff.access.detached')}</Text> : null}
            <Text style={ui.text}>
                {link ? until('manageStaff.staff.access.waiting', link.expires_at) : t(waiting ? 'manageStaff.staff.access.invited' : 'manageStaff.staff.access.none')}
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
