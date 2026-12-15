import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Section from '../../components/ui/Section';
import { BusinessEntryRows } from '../../components/BusinessEntryRows';
import { useUserRole } from '../../hooks/useUserRole';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';

/**
 * «Для бизнеса» at the end of Profile (client design §4.6): one group with the account's other
 * cabinets (the website's «У вас также есть доступ к…» banner) and the «Подключить бизнес» /
 * «Стать сотрудником» applications (BusinessEntryRows).
 */
export function CabinetWorkspacesBlock() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { isBusinessManager, isStaff, isSuperAdmin } = useUserRole();

    return (
        <Section
            title={t('cabinet.forBusiness.title')}
            caption={isSuperAdmin ? t('parity.workspaces.adminOnWeb') : undefined}
            testID="profile-for-business"
        >
            {isBusinessManager || isStaff ? <ListGroup inset>
                {isBusinessManager ? (
                    <ListRow
                        icon="briefcase-outline"
                        title={t('parity.workspaces.dashboard')}
                        onPress={() => navigation.navigate('Main', { screen: 'Dashboard' })}
                        testID="profile-for-business-dashboard"
                    />
                ) : null}
                {isStaff ? (
                    <ListRow
                        icon="person-outline"
                        title={t('parity.workspaces.staff')}
                        onPress={() => navigation.navigate('Main', { screen: 'Staff' })}
                        testID="profile-for-business-staff"
                    />
                ) : null}
            </ListGroup> : null}
            <BusinessEntryRows testID="profile-for-business-entries" />
        </Section>
    );
}
