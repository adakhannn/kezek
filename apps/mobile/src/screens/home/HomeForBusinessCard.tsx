import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import ListRow, { ListGroup } from '../../components/ui/ListRow';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';

/**
 * The one neutral business entry at the very end of Home (client design §4.1): «Вы владелец
 * салона? Подключить Kezek» opens the existing application flow. No gradient, no card; joining a
 * team lives in Profile.
 */
export function HomeForBusinessRow() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <ListGroup inset testID="home-for-business">
            <ListRow
                icon="storefront-outline"
                iconTone="neutral"
                title={t('discovery.home.ownerTitle')}
                subtitle={t('discovery.home.ownerAction')}
                onPress={() => navigation.navigate('BusinessApply')}
            />
        </ListGroup>
    );
}
