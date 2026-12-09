import EmptyState from '../../components/ui/EmptyState';
import Screen from '../../components/ui/Screen';
import { useLanguage } from '../../i18n';

/** «Выходные команды» (day-off CONTRACT §4); the board lands in the next commit of P4. */
export default function ManageDaysOffScreen() {
    const { t } = useLanguage();
    return (
        <Screen testID="manage-days-off-screen">
            <EmptyState icon="calendar-outline" title={t('manageDaysOff.unavailableTitle')} message={t('manageDaysOff.unavailableMessage')} />
        </Screen>
    );
}
