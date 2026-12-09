import EmptyState from '../../components/ui/EmptyState';
import Screen from '../../components/ui/Screen';
import { useLanguage } from '../../i18n';

/** «Выходные» of the master (day-off CONTRACT §5); the board lands in the next commit of P3. */
export default function StaffDaysOffScreen() {
    const { t } = useLanguage();
    return (
        <Screen testID="staff-days-off-screen">
            <EmptyState icon="calendar-outline" title={t('staffDaysOff.unavailableTitle')} message={t('staffDaysOff.unavailableMessage')} />
        </Screen>
    );
}
