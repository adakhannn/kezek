import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import ListRow, { ListGroup } from '../../components/ui/ListRow';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';

/** The client home's way into «Лучшие мастера» (the website's header link to /top). */
export function TopMastersEntry() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <ListGroup inset testID="home-top-masters">
            <ListRow
                icon="trophy-outline"
                title={t('ratings.nav.top')}
                subtitle={t('ratings.top.entryHint')}
                onPress={() => navigation.navigate('TopMasters')}
            />
        </ListGroup>
    );
}
