import EmptyState from '../../components/ui/EmptyState';
import Screen from '../../components/ui/Screen';
import { useLanguage } from '../../i18n';

/** The day-off log of one week (day-off CONTRACT §4); the list lands in the next commit of P4. */
export default function ManageDaysOffLogScreen() {
    const { t } = useLanguage();
    return (
        <Screen testID="manage-days-off-log">
            <EmptyState icon="list-outline" title={t('manageDaysOff.log.empty')} />
        </Screen>
    );
}
