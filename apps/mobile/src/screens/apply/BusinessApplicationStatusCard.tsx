import { Text, View } from 'react-native';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { useLanguage } from '../../i18n';
import { formatDate } from '../../utils/format';
import type { CategoryOption, MyBusinessApplication } from './applicationModel';
import { applyStyles as styles } from './applyStyles';

type Props = {
    application: MyBusinessApplication;
    categories: CategoryOption[];
    onOpenWorkspace: () => void;
    openingWorkspace: boolean;
    onReapply: () => void;
};

/** The applicant's latest application, as the website's /business/apply shows it. */
export function BusinessApplicationStatusCard({ application, categories, onOpenWorkspace, openingWorkspace, onReapply }: Props) {
    const { t, locale } = useLanguage();
    const categoryName = application.category
        ? categories.find((category) => category.slug === application.category)?.name ?? application.category
        : null;

    const details = (
        <View style={styles.cardGap}>
            <View>
                <Text style={styles.hint}>{t('parity.apply.status.business')}</Text>
                <Text style={styles.rowText}>{application.business_name}</Text>
            </View>
            {categoryName ? (
                <View>
                    <Text style={styles.hint}>{t('parity.apply.status.category')}</Text>
                    <Text style={styles.rowText}>{categoryName}</Text>
                </View>
            ) : null}
        </View>
    );

    if (application.status === 'approved') {
        return (
            <Card variant="plain" padding="md" style={styles.cardGap} testID="application-status-approved">
                <Text style={styles.sectionTitle} accessibilityRole="header">{t('parity.apply.status.approved.title')}</Text>
                <Text style={styles.description}>
                    {t('parity.apply.status.approved.description', { business: application.business_name })}
                </Text>
                {details}
                <Button
                    title={t('parity.apply.status.approved.open')}
                    onPress={onOpenWorkspace}
                    loading={openingWorkspace}
                    disabled={openingWorkspace}
                    fullWidth
                />
            </Card>
        );
    }

    if (application.status === 'rejected') {
        return (
            <Card variant="plain" padding="md" style={styles.cardGap} testID="application-status-rejected">
                <Text style={styles.sectionTitle} accessibilityRole="header">{t('parity.apply.status.rejected.title')}</Text>
                {application.rejection_reason ? (
                    <View style={styles.warningBox}>
                        <Text style={styles.rowText}>
                            {t('parity.apply.status.rejected.reason', { reason: application.rejection_reason })}
                        </Text>
                    </View>
                ) : null}
                <Text style={styles.description}>{t('parity.apply.status.rejected.description')}</Text>
                {details}
                <Button title={t('parity.apply.status.rejected.retry')} onPress={onReapply} fullWidth />
            </Card>
        );
    }

    return (
        <Card variant="plain" padding="md" style={styles.cardGap} testID="application-status-pending">
            <Text style={styles.sectionTitle} accessibilityRole="header">{t('parity.apply.status.pending.title')}</Text>
            <Text style={styles.hint}>
                {t('parity.apply.status.pending.sentAt', { date: formatDate(application.created_at, locale) })}
            </Text>
            <Text style={styles.description}>{t('parity.apply.status.pending.next')}</Text>
            {details}
            <Text style={styles.muted}>{t('parity.apply.status.pending.formHidden')}</Text>
        </Card>
    );
}
