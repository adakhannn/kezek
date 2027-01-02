import { Text, View } from 'react-native';
import { categoryName } from '@shared-client/categoryNames';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { useLanguage } from '../../i18n';
import { formatDate } from '../../utils/format';
import type { CategoryOption, MyBusinessApplication } from './applicationModel';
import { applyStyles as styles } from './applyStyles';

type Props = {
    application: MyBusinessApplication;
    categories: CategoryOption[];
    /** Sent a moment ago, from this screen. */
    justSent: boolean;
    /** The decision reaches this account in Telegram. */
    telegramReady: boolean;
    onConnectTelegram: () => void;
    onOpenWorkspace: () => void;
    openingWorkspace: boolean;
    onReapply: () => void;
};

/** The person's latest application, as the website's /business/apply shows it: what is true now and the one next thing to do. */
export function BusinessApplicationStatus({
    application, categories, justSent, telegramReady, onConnectTelegram, onOpenWorkspace, openingWorkspace, onReapply,
}: Props) {
    const { t, locale } = useLanguage();
    const heading = (title: string, text: string) => (
        <View style={styles.intro} accessibilityLiveRegion="polite">
            <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text>
            <Text style={styles.description}>{text}</Text>
        </View>
    );

    if (application.status === 'approved') {
        return (
            <View style={styles.statusGap} testID="application-status-approved">
                {heading(t('parity.apply.status.approved.title'), t('parity.apply.status.approved.description', { business: application.business_name }))}
                <Button title={t('parity.apply.status.approved.open')} onPress={onOpenWorkspace} loading={openingWorkspace} disabled={openingWorkspace} fullWidth />
                <Button title={t('parity.apply.status.approved.another')} onPress={onReapply} variant="outline" fullWidth testID="application-another" />
            </View>
        );
    }

    const listed = categories.find(({ slug }) => slug === application.category);
    const summary = (
        <Text style={styles.hint}>
            {[
                application.business_name,
                application.category ? categoryName(application.category, listed?.name, locale) : null,
                t('parity.apply.status.pending.sentAt', { date: formatDate(application.created_at, locale) }),
            ].filter(Boolean).join(' · ')}
        </Text>
    );

    if (application.status === 'rejected') {
        return (
            <View style={styles.statusGap} testID="application-status-rejected">
                {heading(t('parity.apply.status.rejected.title'), t('parity.apply.status.rejected.description'))}
                {application.rejection_reason ? (
                    <Card variant="plain" padding="md">
                        <Text style={styles.cardText}>{t('parity.apply.status.rejected.reason', { reason: application.rejection_reason })}</Text>
                    </Card>
                ) : null}
                {summary}
                <Button title={t('parity.apply.status.rejected.retry')} onPress={onReapply} fullWidth />
            </View>
        );
    }

    return (
        <View style={styles.statusGap} testID="application-status-pending">
            {heading(t(justSent ? 'parity.apply.success.title' : 'parity.apply.status.pending.title'), t('parity.apply.status.pending.next'))}
            {summary}
            {telegramReady ? <Text style={styles.hint}>{t('parity.apply.status.pending.telegramReady')}</Text> : (
                <Card variant="plain" padding="md" style={styles.cardGap}>
                    <View style={styles.intro}>
                        <Text style={styles.cardTitle}>{t('parity.apply.status.pending.telegramTitle')}</Text>
                        <Text style={styles.hint}>{t('parity.apply.status.pending.telegram')}</Text>
                    </View>
                    <Button title={t('parity.apply.status.pending.connectTelegram')} onPress={onConnectTelegram} variant="outline" fullWidth testID="application-connect-telegram" />
                </Card>
            )}
            <Card variant="plain" padding="md" style={styles.intro}>
                <Text style={styles.cardTitle}>{t('parity.apply.prepare.title')}</Text>
                {(['branch', 'services', 'masters'] as const).map((item) => (
                    <Text key={item} style={styles.hint}>{`• ${t(`parity.apply.prepare.${item}`)}`}</Text>
                ))}
            </Card>
        </View>
    );
}
